package com.playdata.calen.ledger.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.domain.LedgerEntry;
import com.playdata.calen.ledger.repository.LedgerEntryRepository;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.TimeUnit;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.DisabledIfEnvironmentVariable;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Real Excel bytes, HTTP provider adapter, MVC, worker and in-memory database. The model is a fixture unless explicitly opted in. */
@SpringBootTest(properties = {
        "app.seed.enabled=false",
        "spring.datasource.url=jdbc:h2:mem:excel-flow-${random.uuid};MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password=",
        "app.ledger.ai.enabled=true", "app.ledger.ai.allowed-provider-hosts=127.0.0.1",
        "app.ledger.ai.excel.enabled=true", "app.ledger.ai.excel.provider=openai",
        "app.ledger.ai.excel.model=fixture-layout-model", "app.ledger.ai.excel.api-key=fixture-only",
        "app.ledger.ai.excel.chat-path=/v1/chat/completions", "app.ledger.ai.connect-timeout=2s", "app.ledger.ai.read-timeout=5s"
})
@AutoConfigureMockMvc
class LedgerExcelImportFlowIntegrationTest {
    private static final String BASE = "/api/entries/imports/excel";
    private static final String LIVE_GATEWAY_OPT_IN = "CALEN_EXCEL_IMPORT_LIVE_E2E";
    private static final ObjectMapper FIXTURE_JSON = new ObjectMapper();
    private static final ConcurrentLinkedQueue<JsonNode> requests = new ConcurrentLinkedQueue<>();
    private static HttpServer fakeGateway;

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired AppUserRepository users;
    @Autowired LedgerEntryRepository entries;

    @DynamicPropertySource
    static void gateway(DynamicPropertyRegistry registry) throws IOException {
        if ("1".equals(System.getenv(LIVE_GATEWAY_OPT_IN))) {
            URI url = URI.create(requiredEnvironment("CALEN_EXCEL_SMOKE_GATEWAY_URL"));
            if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null
                    || url.getUserInfo() != null || url.getQuery() != null || url.getFragment() != null) {
                throw new IllegalArgumentException("The live workbook fixture requires an HTTPS gateway base URL.");
            }
            registry.add("app.ledger.ai.allowed-provider-hosts", url::getHost);
            registry.add("app.ledger.ai.excel.base-url", url::toString);
            registry.add("app.ledger.ai.excel.api-key", () -> requiredEnvironment("CALEN_EXCEL_SMOKE_GATEWAY_KEY"));
            registry.add("app.ledger.ai.excel.model", () -> requiredEnvironment("CALEN_EXCEL_IMPORT_LIVE_MODEL"));
            registry.add("app.ledger.ai.connect-timeout", () -> "5s");
            registry.add("app.ledger.ai.read-timeout", () -> "45s");
            return;
        }
        fakeGateway = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        fakeGateway.createContext("/v1/chat/completions", exchange -> {
            try (exchange) {
                if (!"POST".equals(exchange.getRequestMethod()) || !"Bearer fixture-only".equals(exchange.getRequestHeaders().getFirst("Authorization"))) {
                    exchange.sendResponseHeaders(401, -1);
                    return;
                }
                var request = FIXTURE_JSON.readTree(exchange.getRequestBody());
                requests.add(request);
                var sample = FIXTURE_JSON.readTree(request.at("/messages/1/content").asText());
                String layout = sample.path("maxColumn").asInt() == 5 ? """
                        {"regions":[{"firstDataRow":2,"lastDataRow":4,"dateColumn":1,"timeColumn":1,"titleColumn":2,
                         "amountColumn":0,"expenseColumn":3,"incomeColumn":4,"typeColumn":0,"direction":"SPLIT_COLUMNS",
                         "paymentColumn":0,"groupColumn":0,"detailColumn":0,"memoColumn":0}]}
                        """ : "{\"regions\":[]}";
                var completion = FIXTURE_JSON.createObjectNode();
                completion.putArray("choices").addObject().put("finish_reason", "stop").putObject("message").put("content", layout);
                byte[] bytes = FIXTURE_JSON.writeValueAsBytes(completion);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, bytes.length);
                exchange.getResponseBody().write(bytes);
            }
        });
        fakeGateway.start();
        registry.add("app.ledger.ai.excel.base-url", () -> "http://127.0.0.1:" + fakeGateway.getAddress().getPort());
    }

    @AfterAll static void stopGateway() { if (fakeGateway != null) fakeGateway.stop(0); }

    @Test
    @DisabledIfEnvironmentVariable(named = LIVE_GATEWAY_OPT_IN, matches = "1")
    void realUploadStoresOnlyReviewedRowsWithOriginalDatesAndPreciseAmounts() throws Exception {
        AppUser owner = identity(), other = identity();
        var file = workbookFile(false);
        var inspection = mapper.readTree(mvc.perform(multipart(BASE + "/preview-ai/inspect").file(file)
                        .with(user(AppUserPrincipal.from(owner))).with(csrf()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(inspection.path("aiAvailable").asBoolean()).isTrue();
        assertThat(inspection.path("sheets")).hasSize(3);
        assertThat(inspection.path("hiddenSheetCount").asInt()).isEqualTo(1);
        assertThat(requests).isEmpty();

        String firstJob = start(owner, file, "0,1", null, null);
        var first = completed(owner, firstJob);
        assertThat(first.at("/sheetCoverage/1/unprocessedRowNumbers/0").asInt()).isEqualTo(1);
        assertThat(first.path("rows")).hasSize(3);
        assertThat(first.at("/rows/0/amount").decimalValue()).isEqualByComparingTo("1250.25");
        assertThat(first.at("/rows/0/entryTime").asText()).startsWith("09:30");
        assertThat(first.at("/rows/1/entryType").asText()).isEqualTo("INCOME");
        mvc.perform(get(BASE + "/preview-ai/jobs/" + firstJob).with(user(AppUserPrincipal.from(other))))
                .andExpect(status().isNotFound());
        mvc.perform(post(BASE + "/commit").with(user(AppUserPrincipal.from(owner))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(commitBody(firstJob, first)))
                .andExpect(status().isBadRequest());
        assertThat(entries.findAllByOwnerIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(owner.getId())).isEmpty();

        var correction = new MockMultipartFile("correction", "columns.json", "application/json", """
                {"table":{"firstDataRow":1,"lastDataRow":1,"dateColumn":1,"titleColumn":2,"amountColumn":3,
                 "direction":"EXPENSE"},"excludedRows":[]}
                """.getBytes(StandardCharsets.UTF_8));
        String repairedJob = start(owner, file, "1", firstJob, correction);
        var repaired = completed(owner, repairedJob);
        assertThat(repaired.path("rows")).hasSize(4);
        assertThat(repaired.at("/sheetCoverage/1/unprocessedRowNumbers")).isEmpty();
        assertThat(requests).hasSize(2).allSatisfy(request -> {
            assertThat(request.path("model").asText()).isEqualTo("fixture-layout-model");
            assertThat(request.at("/response_format/type").asText()).isEqualTo("json_schema");
            assertThat(request.at("/messages/1/content").asText())
                    .doesNotContain("1250.25", "333.85", "2026-05", "샘플 동일 내역", "숨겨진 기록", "선택하지 않은 기록");
        });

        byte[] commit = commitBody(repairedJob, repaired);
        var unknownRow = (com.fasterxml.jackson.databind.node.ObjectNode) mapper.readTree(commit).at("/rows/0");
        unknownRow.put("sourceRowNumber", 987);
        var invalid = mapper.createObjectNode().put("analysisJobId", repairedJob);
        invalid.putArray("rows").add(unknownRow);
        mvc.perform(post(BASE + "/commit").with(user(AppUserPrincipal.from(owner))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsBytes(invalid)))
                .andExpect(status().isBadRequest());
        assertThat(entries.findAllByOwnerIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(owner.getId())).isEmpty();

        var outcome = mapper.readTree(mvc.perform(post(BASE + "/commit").with(user(AppUserPrincipal.from(owner))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(commit))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(outcome.path("importedCount").asInt()).isEqualTo(4);
        assertThat(outcome.path("skippedCount").asInt()).isZero();
        var saved = entries.findAllByOwnerIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(owner.getId());
        assertThat(saved).extracting(LedgerEntry::getEntryType).containsExactly(EntryType.EXPENSE, EntryType.INCOME, EntryType.EXPENSE, EntryType.EXPENSE);
        var bankDate = LocalDate.of(2026, 5, 3);
        assertThat(saved).extracting(LedgerEntry::getEntryDate).containsExactly(bankDate, bankDate, bankDate, LocalDate.of(2026, 5, 4));
        assertThat(saved).extracting(LedgerEntry::getEntryTime).containsExactly(LocalTime.of(9, 30), LocalTime.of(11, 45), LocalTime.of(9, 30), null);
        assertThat(saved.get(0).getAmount()).isEqualByComparingTo("1250.25");
        assertThat(saved.get(1).getAmount()).isEqualByComparingTo("1250.25");
        assertThat(saved.get(2).getAmount()).isEqualByComparingTo("1250.25");
        assertThat(saved.get(3).getAmount()).isEqualByComparingTo("333.85");

        String reanalysis = start(owner, file, "0", null, null);
        var repeated = mapper.readTree(mvc.perform(post(BASE + "/commit").with(user(AppUserPrincipal.from(owner))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(commitBody(reanalysis, completed(owner, reanalysis))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(repeated.path("importedCount").asInt()).isZero();
        assertThat(repeated.path("skippedCount").asInt()).isEqualTo(3);
        assertThat(entries.findAllByOwnerIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(owner.getId())).hasSize(4);
        assertThat(entries.findAllByOwnerIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(other.getId())).isEmpty();
    }

    @Test
    @EnabledIfEnvironmentVariable(named = LIVE_GATEWAY_OPT_IN, matches = "1")
    void configuredModelImportsTwoDifferentSheetLayoutsIntoAnIsolatedDatabase() throws Exception {
        AppUser owner = identity();
        var file = workbookFile(true);
        var inspection = mapper.readTree(mvc.perform(multipart(BASE + "/preview-ai/inspect").file(file)
                        .with(user(AppUserPrincipal.from(owner))).with(csrf()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(inspection.path("aiAvailable").asBoolean()).isTrue();
        assertThat(inspection.path("sheets")).hasSize(3);
        assertThat(inspection.path("hiddenSheetCount").asInt()).isEqualTo(1);

        String job = start(owner, file, "0,1", null, null);
        var preview = completed(owner, job, 115, 350);
        assertThat(preview.path("sheetCoverage")).hasSize(2).allSatisfy(sheet ->
                assertThat(sheet.path("unprocessedRowNumbers")).as("Unprocessed rows in %s", sheet.path("sheetName").asText()).isEmpty());
        assertThat(preview.path("rows")).hasSize(5).allSatisfy(row -> assertThat(row.path("ready").asBoolean()).isTrue());
        assertThat(entries.findAllByOwnerIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(owner.getId())).isEmpty();

        var commit = commitBody(job, preview);
        var outcome = mapper.readTree(mvc.perform(post(BASE + "/commit").with(user(AppUserPrincipal.from(owner))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(commit))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(outcome.path("importedCount").asInt()).isEqualTo(5);
        var stored = entries.findAllByOwnerIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(owner.getId());
        assertThat(stored).extracting(LedgerEntry::getEntryType)
                .containsExactly(EntryType.EXPENSE, EntryType.INCOME, EntryType.EXPENSE, EntryType.INCOME, EntryType.EXPENSE);
        assertThat(stored).extracting(row -> row.getAmount().toPlainString())
                .containsExactly("1250.25", "1250.25", "1250.25", "333.85", "75.10");
        assertThat(stored).extracting(LedgerEntry::getEntryDate)
                .containsExactly(LocalDate.of(2026, 5, 3), LocalDate.of(2026, 5, 3), LocalDate.of(2026, 5, 3), LocalDate.of(2026, 5, 4), LocalDate.of(2026, 5, 4));

        var repeated = mapper.readTree(mvc.perform(post(BASE + "/commit").with(user(AppUserPrincipal.from(owner))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(commit))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(repeated.path("importedCount").asInt()).isZero();
        assertThat(repeated.path("skippedCount").asInt()).isEqualTo(5);
    }

    private String start(AppUser owner, MockMultipartFile file, String sheets, String retryOf, MockMultipartFile correction) throws Exception {
        var request = multipart(BASE + "/preview-ai/jobs").file(file);
        request.param("sheets", sheets);
        if (retryOf != null) request.param("retryOf", retryOf);
        if (correction != null) request.file(correction);
        var body = mapper.readTree(mvc.perform(request.with(user(AppUserPrincipal.from(owner))).with(csrf()))
                .andExpect(status().isAccepted()).andReturn().getResponse().getContentAsByteArray());
        return body.path("jobId").asText();
    }

    private JsonNode completed(AppUser owner, String id) throws Exception {
        return completed(owner, id, 15, 40);
    }

    private JsonNode completed(AppUser owner, String id, int timeoutSeconds, int pollMillis) throws Exception {
        long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds);
        do {
            var body = mapper.readTree(mvc.perform(get(BASE + "/preview-ai/jobs/" + id).with(user(AppUserPrincipal.from(owner))))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
            if ("COMPLETED".equals(body.path("status").asText())) return body.path("result");
            assertThat(body.path("status").asText()).as("Excel job error: %s", body.path("errorMessage").asText()).isEqualTo("PROCESSING");
            Thread.sleep(pollMillis);
        } while (System.nanoTime() < until);
        throw new AssertionError("Excel job did not reach a terminal state");
    }

    private byte[] commitBody(String id, JsonNode preview) throws IOException {
        var command = mapper.createObjectNode().put("analysisJobId", id);
        var rows = command.putArray("rows");
        for (var source : preview.path("rows")) {
            var row = rows.addObject().put("selected", true);
            for (String field : new String[]{"sourceSheetName", "sourceRowNumber", "entryDate", "entryTime", "title", "amount", "entryType"}) row.set(field, source.path(field));
        }
        return mapper.writeValueAsBytes(command);
    }

    private AppUser identity() {
        var account = new AppUser();
        account.setLoginId("excel-fixture-" + UUID.randomUUID());
        account.setDisplayName("Excel fixture");
        account.setPasswordHash("test-only-hash");
        return users.saveAndFlush(account);
    }

    private static MockMultipartFile workbookFile(boolean withSettlementHeader) throws IOException {
        try (var workbook = new XSSFWorkbook(); var bytes = new ByteArrayOutputStream()) {
            var bank = workbook.createSheet("1월");
            cells(bank.createRow(0), "거래일시", "적요", "출금", "입금", "잔액");
            var timeStyle = workbook.createCellStyle(); timeStyle.setDataFormat(workbook.createDataFormat().getFormat("yyyy-mm-dd hh:mm"));
            var moneyStyle = workbook.createCellStyle(); moneyStyle.setDataFormat(workbook.createDataFormat().getFormat("#,##0"));
            var debit = bank.createRow(1);
            debit.createCell(0).setCellValue(LocalDateTime.of(2026, 5, 3, 9, 30)); debit.getCell(0).setCellStyle(timeStyle);
            debit.createCell(1).setCellValue("샘플 동일 내역"); debit.createCell(2).setCellValue(1250.25); debit.getCell(2).setCellStyle(moneyStyle);
            debit.createCell(4).setCellValue(2000);
            var credit = bank.createRow(2);
            credit.createCell(0).setCellValue(LocalDateTime.of(2026, 5, 3, 11, 45)); credit.getCell(0).setCellStyle(timeStyle);
            credit.createCell(1).setCellValue("샘플 동일 내역"); credit.createCell(3).setCellFormula("1000+250.25");
            workbook.getCreationHelper().createFormulaEvaluator().evaluateFormulaCell(credit.getCell(3));
            credit.createCell(4).setCellValue(3250.25);
            var secondDebit = bank.createRow(3);
            secondDebit.createCell(0).setCellValue(LocalDateTime.of(2026, 5, 3, 9, 30)); secondDebit.getCell(0).setCellStyle(timeStyle);
            secondDebit.createCell(1).setCellValue("샘플 동일 내역"); secondDebit.createCell(2).setCellValue(1250.25);
            secondDebit.createCell(4).setCellValue(2000);
            var settlement = workbook.createSheet("정산");
            if (withSettlementHeader) {
                cells(settlement.createRow(0), "적요", "입금", "거래일", "비고", "출금");
                cells(settlement.createRow(1), "샘플 정산 수입", "333.85", "2026-05-04", "검증용", "");
                cells(settlement.createRow(2), "샘플 정산 지출", "", "2026-05-04", "검증용", "75.10");
            } else {
                cells(settlement.createRow(0), "2026-05-04", "샘플 정산", "333.85");
            }
            cells(workbook.createSheet("선택 제외").createRow(0), "선택하지 않은 기록");
            cells(workbook.createSheet("비공개").createRow(0), "숨겨진 기록");
            workbook.setSheetHidden(3, true);
            workbook.write(bytes);
            return new MockMultipartFile("file", "flow.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes.toByteArray());
        }
    }

    private static void cells(Row row, String... values) {
        for (int i = 0; i < values.length; i++) row.createCell(i).setCellValue(values[i]);
    }

    private static String requiredEnvironment(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalArgumentException("Missing environment variable: " + name);
        return value.trim();
    }
}
