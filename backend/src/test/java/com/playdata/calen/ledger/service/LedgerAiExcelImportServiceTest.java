package com.playdata.calen.ledger.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.playdata.calen.account.service.AppUserService;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.adapter.out.ai.LedgerWorkbookResponseCodec;
import com.playdata.calen.ledger.adapter.out.serialization.JacksonPreparedLedgerWorkbookAdapter;
import com.playdata.calen.ledger.application.service.AnalyzeLedgerWorkbookService;
import com.playdata.calen.ledger.dto.LedgerExcelPreviewResponse;
import com.playdata.calen.ledger.repository.CategoryDetailRepository;
import com.playdata.calen.ledger.repository.CategoryGroupRepository;
import com.playdata.calen.ledger.repository.PaymentMethodRepository;
import java.lang.reflect.Method;
import java.util.List;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

class LedgerAiExcelImportServiceTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final CategoryGroupRepository categoryGroupRepository = Mockito.mock(CategoryGroupRepository.class);
    private final CategoryDetailRepository categoryDetailRepository = Mockito.mock(CategoryDetailRepository.class);
    private final PaymentMethodRepository paymentMethodRepository = Mockito.mock(PaymentMethodRepository.class);
    private final LedgerWorkbookResponseCodec responseCodec = new LedgerWorkbookResponseCodec(objectMapper);
    private final java.util.concurrent.atomic.AtomicReference<String> remoteResponse = new java.util.concurrent.atomic.AtomicReference<>();
    private final LedgerAiExcelImportService service = new LedgerAiExcelImportService(
            Mockito.mock(AppUserService.class),
            new LedgerAiAnalysisProperties(),
            objectMapper,
            categoryGroupRepository,
            categoryDetailRepository,
            paymentMethodRepository,
            new AnalyzeLedgerWorkbookService(new JacksonPreparedLedgerWorkbookAdapter(objectMapper), payload -> responseCodec.decode(remoteResponse.get()))
    );

    @Test
    void previewAcceptsOnlyRowsLinkedToOriginalWorkbookSourceIds() throws Exception {
        prepareKnownChoices();
        try (XSSFWorkbook workbook = workbookWithOneTransaction()) {
            Object workbookPayload = ReflectionTestUtils.invokeMethod(
                    service, "buildWorkbookPayload", 7L, "ledger.xlsx", workbook
            );
            workbookPayload = objectMapper.readValue(objectMapper.writeValueAsString(workbookPayload), workbookPayload.getClass());
            ObjectNode payload = (ObjectNode) payloadOf(workbookPayload);
            // Simulate an already persisted row-extraction job from the previous release.
            payload.put("contractVersion", 2);
            assertThat(payload.at("/sheets/0/rows/1/sourceId").asText()).isEqualTo("sheet-0-row-2");

            String aiResponse = """
                    {
                      "rows": [
                        {
                          "sourceId": "sheet-0-row-2",
                          "entryDate": "2026-07-13",
                          "entryTime": "10:30",
                          "title": "Coffee",
                          "memo": "original row",
                          "amount": 4500,
                          "entryType": "EXPENSE",
                          "paymentMethodName": "",
                          "categoryGroupName": "",
                          "categoryDetailName": ""
                        },
                        {
                          "sourceId": "invented-row",
                          "entryDate": "2026-07-13",
                          "title": "Invented transaction",
                          "amount": 9999,
                          "entryType": "EXPENSE"
                        }
                      ]
                    }
                    """;

            remoteResponse.set(aiResponse);
            LedgerExcelPreviewResponse response = service.analyzePreparedInput(objectMapper.writeValueAsString(workbookPayload));

            assertThat(response.rows()).hasSize(1);
            assertThat(response.rows().get(0).sourceRowNumber()).isEqualTo(2);
            assertThat(response.rows().get(0).title()).isEqualTo("Coffee");
            assertThat(response.notes()).anyMatch(note -> note.contains("원본 Excel 행과 연결"));
            assertThat(response.sheetCoverage().get(0).unprocessedRowNumbers()).containsExactly(1);
        }
    }

    @Test
    void extractsOpenAiContentArrayResponses() {
        String response = """
                {"choices":[{"message":{"content":[{"type":"output_text","text":"{\\\"rows\\\":[]}"}]}}]}
                """;

        String content = ReflectionTestUtils.invokeMethod(responseCodec, "extractAssistantContent", response);

        assertThat(content).isEqualTo("{\"rows\":[]}");
    }

    private void prepareKnownChoices() {
        when(categoryGroupRepository.findAllByOwnerIdAndActiveTrueOrderByDisplayOrderAscIdAsc(7L)).thenReturn(List.of());
        when(paymentMethodRepository.findAllByOwnerIdAndActiveTrueOrderByDisplayOrderAscIdAsc(7L)).thenReturn(List.of());
    }

    @Test void preparationRetainsRowsBeyondTheOldLimitAcrossSheetsAndStableSourceIds() throws Exception {
        prepareKnownChoices();
        try (var workbook = new XSSFWorkbook()) {
            for (String name : List.of("First","Second")) {
                var sheet = workbook.createSheet(name);
                for (int i=0;i<200;i++) sheet.createRow(i).createCell(0).setCellValue("row "+i);
            }
            Object prepared = ReflectionTestUtils.invokeMethod(service,"buildWorkbookPayload",7L,"book.xlsx",workbook);
            var stored = objectMapper.valueToTree(prepared);
            assertThat(stored.path("includedRows").asInt()).isEqualTo(400);
            assertThat(stored.at("/payload/sheets/0/rows").size()).isEqualTo(200);
            assertThat(stored.at("/payload/sheets/1/rows").size()).isEqualTo(200);
            assertThat(stored.at("/payload/sheets/1/rows/199/sourceId").asText()).isEqualTo("sheet-1-row-200");
            assertThat(stored.path("sourceReferencesById").size()).isEqualTo(400);
            var input = new JacksonPreparedLedgerWorkbookAdapter(objectMapper).read(objectMapper.writeValueAsString(prepared));
            assertThat(input.layoutWindows()).hasSize(6);
            assertThat(input.layoutWindows().stream().flatMap(window -> window.rows().stream()).map(row -> row.reference().sourceId()))
                    .doesNotHaveDuplicates().hasSize(400);
            var laterBatch = objectMapper.readTree(input.layoutWindows().get(5).providerPayload());
            assertThat(laterBatch.path("lastRow").asInt()).isEqualTo(200);
            assertThat(laterBatch.toString()).doesNotContain("row 0", "row 199", "Second", "book.xlsx");
        }
    }

    @Test void layoutReadsSplitAmountsMergedDatesAndChangedColumnPositionsFromOriginalValues() throws Exception {
        prepareKnownChoices();
        try (var workbook = new XSSFWorkbook()) {
            var sheet = workbook.createSheet("입출금");
            cells(sheet, 1, "입출금내역");
            cells(sheet, 2, "거래일", "적요", "출금", "입금", "잔액");
            cells(sheet, 3, "2026-01-05 09:30", "하지원 비공개 점심", "₩1,280.19", "", "9999");
            cells(sheet, 4, "", "비공개 입금", "", "5000", "6841.59");
            sheet.addMergedRegion(new org.apache.poi.ss.util.CellRangeAddress(2, 3, 0, 0));
            cells(sheet, 5, "출금합계", "", "1280.19");
            cells(sheet, 6, "적요", "입금", "출금", "거래일", "잔액");
            cells(sheet, 7, "비공개 변경 이후", "", "(717)", "2026년 1월 6일", "4124.10");
            cells(sheet, 8, "모호한 입출금", "70", "50", "2026-01-07");
            cells(workbook.createSheet("다른 시트"), 1, "보내면 안 되는 값");

            var sent = new java.util.ArrayList<String>();
            var local = new AnalyzeLedgerWorkbookService(new JacksonPreparedLedgerWorkbookAdapter(objectMapper), request -> {
                sent.add(request);
                var table = sent.size() == 1
                        ? new com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Table(3, 5, 1, 1, 2, 0, 3, 4, 0,
                        com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Direction.SPLIT_COLUMNS, 0, 0, 0, 0)
                        : new com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Table(7, 8, 4, 0, 1, 0, 3, 2, 0,
                        com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Direction.SPLIT_COLUMNS, 0, 0, 0, 0);
                return new com.playdata.calen.ledger.domain.model.LedgerWorkbookData.Extraction(List.of(), List.of(), List.of(), List.of(table));
            });
            Object prepared = ReflectionTestUtils.invokeMethod(service, "buildWorkbookPayload", 7L, "personal.xlsx", workbook, List.of(0));
            var preview = local.analyze(objectMapper.writeValueAsString(prepared));
            assertThat(preview.sheetCoverage()).hasSize(1);
            assertThat(preview.sheetCoverage().get(0).excludedRowNumbers()).containsExactly(1, 2, 5, 6);
            assertThat(preview.sheetCoverage().get(0).unprocessedRowNumbers()).isEmpty();
            assertThat(preview.readyRowCount()).isEqualTo(3);
            assertThat(preview.rows()).extracting(row -> row.sourceRowNumber()).containsExactly(3, 4, 7, 8);
            assertThat(preview.rows().get(0).amount()).isEqualByComparingTo("1280.19");
            assertThat(preview.rows().get(1).entryDate()).isEqualTo("2026-01-05");
            assertThat(preview.rows().get(1).amount()).isEqualByComparingTo("5000");
            assertThat(preview.rows().get(2).amount()).isEqualByComparingTo("717");
            assertThat(preview.rows().get(3).issues()).anyMatch(note -> note.contains("입금과 출금이 모두"));
            assertThat(sent).hasSize(2).allSatisfy(request -> assertThat(request)
                    .doesNotContain("개인", "하지원", "1280.19", "1,280.19", "5000", "2026-01-05", "personal.xlsx", "보내면 안 되는 값"));
        }
    }

    @Test void modelsCannotImportABalanceColumnOrInventSourceValues() throws Exception {
        prepareKnownChoices();
        try (var workbook = workbookWithOneTransaction()) {
            workbook.getSheetAt(0).getRow(0).createCell(3).setCellValue("잔액");
            workbook.getSheetAt(0).getRow(1).createCell(3).setCellValue(9999);
            Object prepared = ReflectionTestUtils.invokeMethod(service, "buildWorkbookPayload", 7L, "book.xlsx", workbook);
            var serialized = objectMapper.writeValueAsString(prepared);
            var local = new AnalyzeLedgerWorkbookService(new JacksonPreparedLedgerWorkbookAdapter(objectMapper), payload -> responseCodec.decodeLayout(remoteResponse.get()));
            remoteResponse.set(layoutJson(4));
            assertThat(local.analyze(serialized).sheetCoverage().get(0).unprocessedRowNumbers()).containsExactly(2);
            remoteResponse.set(layoutJson(3));
            var preview = local.analyze(serialized);
            assertThat(preview.rows()).hasSize(1);
            assertThat(preview.rows().get(0).amount()).isEqualByComparingTo("4500");
            assertThat(preview.rows().get(0).entryDate()).isEqualTo("2026-07-13");
        }
    }

    private static String layoutJson(int amountColumn) {
        return """
                {"regions":[{"firstDataRow":2,"lastDataRow":2,"dateColumn":1,"timeColumn":0,"titleColumn":2,
                 "amountColumn":%d,"expenseColumn":0,"incomeColumn":0,"typeColumn":0,"direction":"EXPENSE",
                 "paymentColumn":0,"groupColumn":0,"detailColumn":0,"memoColumn":0}],
                 "rows":[{"entryDate":"1999-01-01","amount":999999,"title":"invented"}]}
                """.formatted(amountColumn);
    }

    private static void cells(Sheet sheet, int number, String... values) {
        var row = sheet.createRow(number - 1);
        for (int i = 0; i < values.length; i++) row.createCell(i).setCellValue(values[i]);
    }

    @Test void preparationKeepsWiderTablesAndCachedValuesWithoutSendingHiddenSheets() throws Exception {
        prepareKnownChoices();
        try (var workbook = new XSSFWorkbook()) {
            var sheet = workbook.createSheet("Sheet"); sheet.createRow(0).createCell(29).setCellValue("was outside");
            var row = sheet.createRow(1); var cell = row.createCell(0); cell.setCellValue(java.time.LocalDate.of(2026,10,16));
            var style = workbook.createCellStyle(); style.setDataFormat(workbook.createDataFormat().getFormat("yyyy-mm-dd")); cell.setCellStyle(style);
            row.createCell(63).setCellValue("last supported column");
            var formula = row.createCell(3); formula.setCellFormula("7+2"); workbook.getCreationHelper().createFormulaEvaluator().evaluateFormulaCell(formula);
            workbook.createSheet("Private").createRow(0).createCell(0).setCellValue("must not be sent");
            workbook.setSheetHidden(1, true);
            Object prepared = ReflectionTestUtils.invokeMethod(service,"buildWorkbookPayload",7L,"book.xlsx",workbook);
            var stored = objectMapper.valueToTree(prepared);
            assertThat(stored.path("includedRows").asInt()).isEqualTo(2);
            assertThat(stored.at("/payload/hiddenSheetCount").asInt()).isEqualTo(1);
            assertThat(stored.toString()).doesNotContain("must not be sent");
            assertThat(stored.at("/payload/sheets/0/rows/0/cells/29").asText()).isEqualTo("was outside");
            assertThat(stored.at("/payload/sheets/0/rows/1/cells/0").asText()).isEqualTo("2026-10-16");
            assertThat(stored.at("/payload/sheets/0/rows/1/cells/3").asText()).isEqualTo("9");
            assertThat(stored.at("/payload/sheets/0/rows/1/cells/63").asText()).isEqualTo("last supported column");
        }
    }

    @Test void rowsBeyondSupportedWidthAndTotalAreRejectedInsteadOfSilentlyDropped() throws Exception {
        prepareKnownChoices();
        try (var workbook = new XSSFWorkbook()) {
            var sheet = workbook.createSheet("Sheet");
            var row = sheet.createRow(0);
            row.createCell(64).setCellValue("a transaction field");
            assertThatThrownBy(() -> ReflectionTestUtils.invokeMethod(service,"buildWorkbookPayload",7L,"book.xlsx",workbook))
                    .hasMessageContaining("64번째 열 이후");
            row.removeCell(row.getCell(64));
            row.createCell(0).setCellValue("first");
            for (int i = 1; i <= 2000; i++) sheet.createRow(i).createCell(0).setCellValue("row " + i);
            assertThatThrownBy(() -> ReflectionTestUtils.invokeMethod(service,"buildWorkbookPayload",7L,"book.xlsx",workbook))
                    .hasMessageContaining("2,000개");
        }
    }

    private XSSFWorkbook workbookWithOneTransaction() {
        XSSFWorkbook workbook = new XSSFWorkbook();
        Sheet sheet = workbook.createSheet("Transactions");
        Row header = sheet.createRow(0);
        header.createCell(0).setCellValue("Date");
        header.createCell(1).setCellValue("Title");
        header.createCell(2).setCellValue("Amount");
        Row transaction = sheet.createRow(1);
        transaction.createCell(0).setCellValue("2026-07-13");
        transaction.createCell(1).setCellValue("Coffee");
        transaction.createCell(2).setCellValue(4500);
        return workbook;
    }

    private JsonNode payloadOf(Object workbookPayload) throws Exception {
        Method payload = workbookPayload.getClass().getDeclaredMethod("payload");
        payload.setAccessible(true);
        return (JsonNode) payload.invoke(workbookPayload);
    }
}
