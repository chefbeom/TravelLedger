package com.playdata.calen.ledger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.ledger.domain.CategoryDetail;
import com.playdata.calen.ledger.domain.CategoryGroup;
import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.domain.LedgerEntry;
import com.playdata.calen.ledger.domain.LedgerEntryChangeHistory;
import com.playdata.calen.ledger.domain.PaymentMethod;
import com.playdata.calen.ledger.domain.PaymentMethodKind;
import com.playdata.calen.ledger.repository.CategoryDetailRepository;
import com.playdata.calen.ledger.repository.CategoryGroupRepository;
import com.playdata.calen.ledger.repository.LedgerEntryChangeHistoryRepository;
import com.playdata.calen.ledger.repository.LedgerEntryRepository;
import com.playdata.calen.ledger.repository.PaymentMethodRepository;
import jakarta.servlet.http.Cookie;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import net.lingala.zip4j.ZipFile;
import net.lingala.zip4j.model.FileHeader;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(properties = {
        "app.seed.enabled=true",
        "app.seed.allow-insecure-default-credentials=true",
        "spring.datasource.url=jdbc:h2:mem:calen-test;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "spring.datasource.username=sa",
        "spring.datasource.password="
})
@AutoConfigureMockMvc
class LedgerEntryUserScopeIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private AppUserRepository appUserRepository;

    @Autowired
    private LedgerEntryRepository ledgerEntryRepository;

    @Autowired
    private LedgerEntryChangeHistoryRepository ledgerEntryChangeHistoryRepository;

    @Autowired
    private CategoryGroupRepository categoryGroupRepository;

    @Autowired
    private CategoryDetailRepository categoryDetailRepository;

    @Autowired
    private PaymentMethodRepository paymentMethodRepository;

    @Test
    void entryCrudIsScopedPerUser() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        MockHttpSession minsuSession = loginAndGetSession("minsu", false);

        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();

        LedgerEntry hanaEntry = ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullAndEntryDateBetweenOrderByEntryDateAscIdAsc(
                        hana.getId(),
                        LocalDate.now().minusYears(1),
                        LocalDate.now().plusDays(1)
                ).stream()
                .findFirst()
                .orElseThrow();

        mockMvc.perform(delete("/api/entries/{id}", hanaEntry.getId()).with(csrf()).session(minsuSession))
                .andExpect(status().isNotFound());

        assertThat(ledgerEntryRepository.findById(hanaEntry.getId())).isPresent();

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("entryDate", hanaEntry.getEntryDate().toString());
        payload.put("title", "Updated entry");
        payload.put("memo", "Updated by owner");
        payload.put("amount", hanaEntry.getAmount());
        payload.put("entryType", hanaEntry.getEntryType().name());
        payload.put("categoryGroupId", hanaEntry.getCategoryGroup().getId());
        payload.put("categoryDetailId", hanaEntry.getCategoryDetail() != null ? hanaEntry.getCategoryDetail().getId() : null);
        payload.put("paymentMethodId", hanaEntry.getPaymentMethod().getId());

        mockMvc.perform(put("/api/entries/{id}", hanaEntry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Updated entry"))
                .andExpect(jsonPath("$.memo").value("Updated by owner"));

        mockMvc.perform(delete("/api/entries/{id}", hanaEntry.getId()).with(csrf()).session(hanaSession))
                .andExpect(status().isOk());

        assertThat(ledgerEntryRepository.findById(hanaEntry.getId())).isPresent();
        assertThat(ledgerEntryRepository.findById(hanaEntry.getId()).orElseThrow().getDeletedAt()).isNotNull();

        mockMvc.perform(get("/api/entries/trash").session(hanaSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].id").value(hanaEntry.getId()));

        mockMvc.perform(post("/api/entries/{id}/restore", hanaEntry.getId()).with(csrf()).session(hanaSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(hanaEntry.getId()));

        assertThat(ledgerEntryRepository.findById(hanaEntry.getId()).orElseThrow().getDeletedAt()).isNull();

        mockMvc.perform(delete("/api/entries/{id}", hanaEntry.getId()).with(csrf()).session(hanaSession))
                .andExpect(status().isOk());

        mockMvc.perform(delete("/api/entries/trash").with(csrf()).session(hanaSession))
                .andExpect(status().isOk());

        assertThat(ledgerEntryRepository.findById(hanaEntry.getId())).isEmpty();
    }

    @Test
    void rememberMeRestoresUserWithoutSession() throws Exception {
        Cookie rememberMeCookie = loginAndGetRememberMeCookie("hana");

        assertThat(rememberMeCookie).isNotNull();
        assertThat(rememberMeCookie.getValue()).isNotBlank();

        mockMvc.perform(get("/api/auth/me").cookie(rememberMeCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.loginId").value("hana"))
                .andExpect(jsonPath("$.displayName").isNotEmpty());
    }

    @Test
    void logoutRevokesRememberMeCookie() throws Exception {
        Cookie rememberMeCookie = loginAndGetRememberMeCookie("hana");

        assertThat(rememberMeCookie).isNotNull();
        assertThat(rememberMeCookie.getValue()).isNotBlank();

        mockMvc.perform(get("/api/auth/me").cookie(rememberMeCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.loginId").value("hana"));

        MvcResult logoutResult = mockMvc.perform(post("/api/auth/logout")
                        .with(csrf())
                        .cookie(rememberMeCookie))
                .andExpect(status().isNoContent())
                .andReturn();

        Cookie clearedCookie = logoutResult.getResponse().getCookie("CALEN_REMEMBER_ME");
        assertThat(clearedCookie).isNotNull();
        assertThat(clearedCookie.getMaxAge()).isZero();

        mockMvc.perform(get("/api/auth/me").cookie(rememberMeCookie))
                .andExpect(status().isUnauthorized());
    }
    @Test
    void rememberMeAutoLoginRotatesTokenAndRejectsPreviousCookie() throws Exception {
        Cookie initialRememberMeCookie = loginAndGetRememberMeCookie("hana");

        assertThat(initialRememberMeCookie).isNotNull();
        assertThat(initialRememberMeCookie.getValue()).isNotBlank();

        MvcResult autoLoginResult = mockMvc.perform(get("/api/auth/me").cookie(initialRememberMeCookie))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.loginId").value("hana"))
                .andReturn();

        Cookie rotatedRememberMeCookie = autoLoginResult.getResponse().getCookie("CALEN_REMEMBER_ME");
        assertThat(rotatedRememberMeCookie).isNotNull();
        assertThat(rotatedRememberMeCookie.getValue()).isNotBlank();
        assertThat(rotatedRememberMeCookie.getValue()).isNotEqualTo(initialRememberMeCookie.getValue());

        mockMvc.perform(get("/api/auth/me").cookie(initialRememberMeCookie))
                .andExpect(status().isUnauthorized());
    }
    @Test
    void loginWithoutRememberDeviceDoesNotIssueReusableRememberMeCookie() throws Exception {
        MvcResult result = login("hana", false);
        Cookie rememberMeCookie = result.getResponse().getCookie("CALEN_REMEMBER_ME");

        if (rememberMeCookie != null) {
            assertThat(rememberMeCookie.getMaxAge()).isZero();
            mockMvc.perform(get("/api/auth/me").cookie(rememberMeCookie))
                    .andExpect(status().isUnauthorized());
        }

        mockMvc.perform(get("/api/auth/me"))
                .andExpect(status().isUnauthorized());
    }
    @Test
    void csvExportRequiresFreshSecondaryPinAndStillEncryptsTheZip() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("from", null);
        payload.put("to", null);

        mockMvc.perform(post("/api/entries/export/csv")
                        .with(csrf()).session(hanaSession).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isBadRequest());

        payload.put("secondaryPin", "87654321");
        mockMvc.perform(post("/api/entries/export/csv")
                        .with(csrf()).session(hanaSession).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist("Content-Disposition"));

        payload.put("secondaryPin", "12345678");
        MvcResult result = mockMvc.perform(post("/api/entries/export/csv")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.containsString("ledger-all.csv.zip")))
                .andReturn();

        Path zipPath = Files.createTempFile("ledger-export-", ".zip");
        try {
            Files.write(zipPath, result.getResponse().getContentAsByteArray());

            try (ZipFile zipFile = new ZipFile(zipPath.toFile(), "12345678".toCharArray())) {
                assertThat(zipFile.isValidZipFile()).isTrue();
                assertThat(zipFile.isEncrypted()).isTrue();

                FileHeader fileHeader = zipFile.getFileHeader("ledger-all.csv");
                assertThat(fileHeader).isNotNull();
                String csvText = new String(zipFile.getInputStream(fileHeader).readAllBytes(), StandardCharsets.UTF_8);
                assertThat(csvText).contains("거래일");
            }
        } finally {
            Files.deleteIfExists(zipPath);
        }
    }

    @Test
    void incomeEntriesUseDashPaymentMethod() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();

        LedgerEntry incomeTemplate = ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullAndEntryDateBetweenOrderByEntryDateAscIdAsc(
                        hana.getId(),
                        LocalDate.now().minusYears(5),
                        LocalDate.now().plusDays(1)
                ).stream()
                .filter(entry -> entry.getEntryType().name().equals("INCOME"))
                .findFirst()
                .orElseThrow();

        LedgerEntry paymentTemplate = ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullAndEntryDateBetweenOrderByEntryDateAscIdAsc(
                        hana.getId(),
                        LocalDate.now().minusYears(5),
                        LocalDate.now().plusDays(1)
                ).stream()
                .findFirst()
                .orElseThrow();

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("entryDate", incomeTemplate.getEntryDate().toString());
        payload.put("title", "income payment placeholder");
        payload.put("memo", "test");
        payload.put("amount", incomeTemplate.getAmount());
        payload.put("entryType", incomeTemplate.getEntryType().name());
        payload.put("categoryGroupId", incomeTemplate.getCategoryGroup().getId());
        payload.put("categoryDetailId", incomeTemplate.getCategoryDetail() != null ? incomeTemplate.getCategoryDetail().getId() : null);
        payload.put("paymentMethodId", paymentTemplate.getPaymentMethod().getId());

        MvcResult result = mockMvc.perform(post("/api/entries")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paymentMethodName").value("-"))
                .andReturn();

        Long createdEntryId = objectMapper.readTree(result.getResponse().getContentAsString()).get("id").asLong();
        LedgerEntry createdEntry = ledgerEntryRepository.findById(createdEntryId).orElseThrow();
        Long storedPaymentMethodId = createdEntry.getPaymentMethod().getId();
        assertThat(paymentMethodRepository.findById(storedPaymentMethodId).orElseThrow().getName()).isEqualTo("-");
    }

    @Test
    @Transactional
    void excelImportCommitNormalizesLongClassificationNames() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate importDate = LocalDate.of(2040, 1, 2);

        Map<String, Object> row = new LinkedHashMap<>();
        row.put("selected", true);
        row.put("sourceSheetName", "long-values");
        row.put("entryDate", importDate.toString());
        row.put("entryTime", null);
        row.put("title", "long import row");
        row.put("memo", "created by import test");
        row.put("amount", "1234");
        row.put("entryType", "EXPENSE");
        row.put("paymentMethodName", "payment-method-name-".repeat(8));
        row.put("categoryGroupName", "category-group-name-".repeat(8));
        row.put("categoryDetailName", "category-detail-name-".repeat(8));
        row.put("sourceRowNumber", 7);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("rows", List.of(row));

        mockMvc.perform(post("/api/entries/imports/excel/commit")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.importedCount").value(1));

        LedgerEntry imported = ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullAndEntryDateBetweenOrderByEntryDateAscIdAsc(
                        hana.getId(),
                        importDate,
                        importDate
                ).stream()
                .filter(entry -> entry.getTitle().equals("long import row"))
                .findFirst()
                .orElseThrow();

        assertThat(imported.getPaymentMethod().getName()).hasSizeLessThanOrEqualTo(80);
        assertThat(imported.getCategoryGroup().getName()).hasSizeLessThanOrEqualTo(80);
        assertThat(imported.getCategoryDetail()).isNotNull();
        assertThat(imported.getCategoryDetail().getName()).hasSizeLessThanOrEqualTo(80);
    }

    @Test
    @Transactional
    void excelImportCommitReusesFirstDuplicatePaymentAndCategoryName() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate importDate = LocalDate.of(2040, 2, 4);

        CategoryGroup firstFoodGroup = new CategoryGroup();
        firstFoodGroup.setOwner(hana);
        firstFoodGroup.setName("중복식비-2040");
        firstFoodGroup.setEntryType(EntryType.EXPENSE);
        firstFoodGroup.setDisplayOrder(0);
        firstFoodGroup.setActive(true);
        categoryGroupRepository.save(firstFoodGroup);

        CategoryGroup duplicateFoodGroup = new CategoryGroup();
        duplicateFoodGroup.setOwner(hana);
        duplicateFoodGroup.setName("중복식비-2040");
        duplicateFoodGroup.setEntryType(EntryType.EXPENSE);
        duplicateFoodGroup.setDisplayOrder(1);
        duplicateFoodGroup.setActive(true);
        categoryGroupRepository.save(duplicateFoodGroup);

        CategoryDetail firstLunchDetail = new CategoryDetail();
        firstLunchDetail.setGroup(firstFoodGroup);
        firstLunchDetail.setName("중복점심-2040");
        firstLunchDetail.setDisplayOrder(0);
        firstLunchDetail.setActive(true);
        categoryDetailRepository.save(firstLunchDetail);

        CategoryDetail duplicateLunchDetail = new CategoryDetail();
        duplicateLunchDetail.setGroup(firstFoodGroup);
        duplicateLunchDetail.setName("중복점심-2040");
        duplicateLunchDetail.setDisplayOrder(1);
        duplicateLunchDetail.setActive(true);
        categoryDetailRepository.save(duplicateLunchDetail);

        PaymentMethod firstLotteCard = new PaymentMethod();
        firstLotteCard.setOwner(hana);
        firstLotteCard.setName("중복롯데카드-2040");
        firstLotteCard.setKind(PaymentMethodKind.CARD);
        firstLotteCard.setDisplayOrder(0);
        firstLotteCard.setActive(true);
        paymentMethodRepository.save(firstLotteCard);

        PaymentMethod duplicateLotteCard = new PaymentMethod();
        duplicateLotteCard.setOwner(hana);
        duplicateLotteCard.setName("중복롯데카드-2040");
        duplicateLotteCard.setKind(PaymentMethodKind.CARD);
        duplicateLotteCard.setDisplayOrder(1);
        duplicateLotteCard.setActive(true);
        paymentMethodRepository.save(duplicateLotteCard);

        Map<String, Object> row = new LinkedHashMap<>();
        row.put("selected", true);
        row.put("sourceSheetName", "6월");
        row.put("entryDate", importDate.toString());
        row.put("entryTime", null);
        row.put("title", "플래에서(머리115000+헤어제품15000) 현대아울렛에서 미선이랑 점심식사");
        row.put("memo", null);
        row.put("amount", "20000");
        row.put("entryType", "EXPENSE");
        row.put("paymentMethodName", "중복롯데카드-2040");
        row.put("categoryGroupName", "중복식비-2040");
        row.put("categoryDetailName", "중복점심-2040");
        row.put("sourceRowNumber", 17);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("rows", List.of(row));

        mockMvc.perform(post("/api/entries/imports/excel/commit")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.importedCount").value(1));

        LedgerEntry imported = ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullAndEntryDateBetweenOrderByEntryDateAscIdAsc(
                        hana.getId(),
                        importDate,
                        importDate
                ).stream()
                .filter(entry -> entry.getTitle().startsWith("플래에서"))
                .findFirst()
                .orElseThrow();

        assertThat(imported.getCategoryGroup().getId()).isEqualTo(firstFoodGroup.getId());
        assertThat(imported.getCategoryDetail()).isNotNull();
        assertThat(imported.getCategoryDetail().getId()).isEqualTo(firstLunchDetail.getId());
        assertThat(imported.getPaymentMethod().getId()).isEqualTo(firstLotteCard.getId());
    }

    @Test
    @Transactional
    void bulkUpdateEntriesChangesOnlySelectedSearchRows() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate entryDate = LocalDate.of(2041, 4, 9);

        PaymentMethod originalPayment = savePaymentMethod(hana, "bulk-original-card-2041", true);
        PaymentMethod targetPayment = savePaymentMethod(hana, "bulk-target-card-2041", true);
        CategoryGroup originalGroup = saveCategoryGroup(hana, "bulk-original-group-2041", true);
        CategoryGroup targetGroup = saveCategoryGroup(hana, "bulk-target-group-2041", true);
        CategoryDetail originalDetail = saveCategoryDetail(originalGroup, "bulk-original-detail-2041", true);
        CategoryDetail targetDetail = saveCategoryDetail(targetGroup, "bulk-target-detail-2041", true);

        LedgerEntry firstSelected = saveLedgerEntry(hana, entryDate, "bulk selected one", originalPayment, originalGroup, originalDetail);
        LedgerEntry secondSelected = saveLedgerEntry(hana, entryDate, "bulk selected two", originalPayment, originalGroup, originalDetail);
        LedgerEntry notSelected = saveLedgerEntry(hana, entryDate, "bulk not selected", originalPayment, originalGroup, originalDetail);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("entryIds", List.of(firstSelected.getId(), secondSelected.getId()));
        payload.put("categoryGroupId", targetGroup.getId());
        payload.put("categoryDetailId", targetDetail.getId());
        payload.put("paymentMethodId", targetPayment.getId());

        mockMvc.perform(patch("/api/entries/bulk")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.updatedCount").value(2));

        LedgerEntry updatedFirst = ledgerEntryRepository.findById(firstSelected.getId()).orElseThrow();
        LedgerEntry updatedSecond = ledgerEntryRepository.findById(secondSelected.getId()).orElseThrow();
        LedgerEntry untouched = ledgerEntryRepository.findById(notSelected.getId()).orElseThrow();

        assertThat(updatedFirst.getCategoryGroup().getId()).isEqualTo(targetGroup.getId());
        assertThat(updatedFirst.getCategoryDetail().getId()).isEqualTo(targetDetail.getId());
        assertThat(updatedFirst.getPaymentMethod().getId()).isEqualTo(targetPayment.getId());
        assertThat(updatedSecond.getCategoryGroup().getId()).isEqualTo(targetGroup.getId());
        assertThat(updatedSecond.getCategoryDetail().getId()).isEqualTo(targetDetail.getId());
        assertThat(updatedSecond.getPaymentMethod().getId()).isEqualTo(targetPayment.getId());
        assertThat(untouched.getCategoryGroup().getId()).isEqualTo(originalGroup.getId());
        assertThat(untouched.getCategoryDetail().getId()).isEqualTo(originalDetail.getId());
        assertThat(untouched.getPaymentMethod().getId()).isEqualTo(originalPayment.getId());
    }

    @Test
    @Transactional
    void entryChangeHistoryCanRestorePreviousSearchEdit() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate entryDate = LocalDate.of(2041, 5, 10);

        PaymentMethod originalPayment = savePaymentMethod(hana, "history-original-card-2041", true);
        PaymentMethod updatedPayment = savePaymentMethod(hana, "history-updated-card-2041", true);
        CategoryGroup originalGroup = saveCategoryGroup(hana, "history-original-group-2041", true);
        CategoryGroup updatedGroup = saveCategoryGroup(hana, "history-updated-group-2041", true);
        CategoryDetail originalDetail = saveCategoryDetail(originalGroup, "history-original-detail-2041", true);
        CategoryDetail updatedDetail = saveCategoryDetail(updatedGroup, "history-updated-detail-2041", true);

        LedgerEntry entry = saveLedgerEntry(hana, entryDate, "history original title", originalPayment, originalGroup, originalDetail);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("entryDate", entryDate.plusDays(1).toString());
        payload.put("entryTime", "13:20");
        payload.put("title", "history updated title");
        payload.put("memo", "history updated memo");
        payload.put("amount", "2500");
        payload.put("entryType", "EXPENSE");
        payload.put("categoryGroupId", updatedGroup.getId());
        payload.put("categoryDetailId", updatedDetail.getId());
        payload.put("paymentMethodId", updatedPayment.getId());

        mockMvc.perform(put("/api/entries/{id}", entry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("history updated title"));

        MvcResult historyResult = mockMvc.perform(get("/api/entries/history")
                        .session(hanaSession)
                        .param("page", "0")
                        .param("size", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].action").value("UPDATE"))
                .andExpect(jsonPath("$.content[0].entryCount").value(1))
                .andReturn();

        Long historyId = objectMapper.readTree(historyResult.getResponse().getContentAsString())
                .get("content")
                .get(0)
                .get("id")
                .asLong();
        LedgerEntryChangeHistory storedHistory = ledgerEntryChangeHistoryRepository.findById(historyId).orElseThrow();
        assertThat(storedHistory.getBeforeSnapshotJson()).isEqualTo("[]");
        assertThat(storedHistory.getAfterSnapshotJson()).isEqualTo("[]");
        assertThat(storedHistory.getChangesJson())
                .contains("\"key\":\"title\"")
                .contains("\"beforeRaw\":\"history original title\"")
                .contains("\"afterRaw\":\"history updated title\"");

        mockMvc.perform(get("/api/entries/history/{historyId}", historyId)
                        .session(hanaSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.changes[0].entryId").value(entry.getId()))
                .andExpect(jsonPath("$.changes[0].fields[*].field", org.hamcrest.Matchers.hasItems("제목", "금액", "대분류", "결제수단")));

        mockMvc.perform(post("/api/entries/history/{historyId}/restore", historyId)
                        .with(csrf())
                        .session(hanaSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.action").value("RESTORE"));

        LedgerEntry restored = ledgerEntryRepository.findById(entry.getId()).orElseThrow();
        assertThat(restored.getEntryDate()).isEqualTo(entryDate);
        assertThat(restored.getTitle()).isEqualTo("history original title");
        assertThat(restored.getCategoryGroup().getId()).isEqualTo(originalGroup.getId());
        assertThat(restored.getCategoryDetail().getId()).isEqualTo(originalDetail.getId());
        assertThat(restored.getPaymentMethod().getId()).isEqualTo(originalPayment.getId());
    }

    @Test
    @Transactional
    void entryChangeHistoryRecordsEachSequentialSingleEdit() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate entryDate = LocalDate.of(2041, 5, 12);

        PaymentMethod payment = savePaymentMethod(hana, "history-sequential-card-2041", true);
        CategoryGroup group = saveCategoryGroup(hana, "history-sequential-group-2041", true);
        CategoryDetail detail = saveCategoryDetail(group, "history-sequential-detail-2041", true);
        LedgerEntry entry = saveLedgerEntry(hana, entryDate, "history sequential original", payment, group, detail);

        Map<String, Object> firstPayload = new LinkedHashMap<>();
        firstPayload.put("entryDate", entryDate.toString());
        firstPayload.put("entryTime", "09:10");
        firstPayload.put("title", "history sequential first edit");
        firstPayload.put("memo", "first single edit");
        firstPayload.put("amount", "1100");
        firstPayload.put("entryType", "EXPENSE");
        firstPayload.put("categoryGroupId", group.getId());
        firstPayload.put("categoryDetailId", detail.getId());
        firstPayload.put("paymentMethodId", payment.getId());

        Map<String, Object> secondPayload = new LinkedHashMap<>(firstPayload);
        secondPayload.put("entryTime", "10:20");
        secondPayload.put("title", "history sequential second edit");
        secondPayload.put("memo", "second single edit");
        secondPayload.put("amount", "2200");

        mockMvc.perform(put("/api/entries/{id}", entry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(firstPayload)))
                .andExpect(status().isOk());

        mockMvc.perform(put("/api/entries/{id}", entry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(secondPayload)))
                .andExpect(status().isOk());

        MvcResult historyResult = mockMvc.perform(get("/api/entries/history")
                        .session(hanaSession)
                        .param("page", "0")
                        .param("size", "10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].action").value("UPDATE"))
                .andExpect(jsonPath("$.content[0].entryCount").value(1))
                .andExpect(jsonPath("$.content[1].action").value("UPDATE"))
                .andExpect(jsonPath("$.content[1].entryCount").value(1))
                .andReturn();

        var content = objectMapper.readTree(historyResult.getResponse().getContentAsString()).get("content");
        Long latestHistoryId = content.get(0).get("id").asLong();
        Long previousHistoryId = content.get(1).get("id").asLong();

        assertThat(latestHistoryId).isNotEqualTo(previousHistoryId);

        mockMvc.perform(get("/api/entries/history/{historyId}", latestHistoryId)
                        .session(hanaSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.changes[0].entryId").value(entry.getId()))
                .andExpect(jsonPath("$.changes[0].afterTitle").value("history sequential second edit"));

        mockMvc.perform(get("/api/entries/history/{historyId}", previousHistoryId)
                        .session(hanaSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.changes[0].entryId").value(entry.getId()))
                .andExpect(jsonPath("$.changes[0].afterTitle").value("history sequential first edit"));
    }

    @Test
    @Transactional
    void ledgerEntryCanCarryTravelSourceAndRestoreIt() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate entryDate = LocalDate.of(2041, 6, 1);

        PaymentMethod payment = savePaymentMethod(hana, "travel-linked-card-2041", true);
        CategoryGroup group = saveCategoryGroup(hana, "travel-linked-group-2041", true, EntryType.EXPENSE);
        CategoryDetail detail = saveCategoryDetail(group, "travel-linked-detail-2041", true);
        LedgerEntry entry = saveLedgerEntry(hana, entryDate, "travel linked original", payment, group, detail);

        Map<String, Object> firstPayload = new LinkedHashMap<>();
        firstPayload.put("entryDate", entryDate.toString());
        firstPayload.put("entryTime", "10:15");
        firstPayload.put("title", "travel linked first");
        firstPayload.put("memo", "from travel plan");
        firstPayload.put("amount", "12000");
        firstPayload.put("entryType", "EXPENSE");
        firstPayload.put("categoryGroupId", group.getId());
        firstPayload.put("categoryDetailId", detail.getId());
        firstPayload.put("paymentMethodId", payment.getId());
        firstPayload.put("travelPlanId", 701L);
        firstPayload.put("travelRecordId", 1701L);

        mockMvc.perform(put("/api/entries/{id}", entry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(firstPayload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.travelPlanId").value(701))
                .andExpect(jsonPath("$.travelRecordId").value(1701));

        Map<String, Object> secondPayload = new LinkedHashMap<>(firstPayload);
        secondPayload.put("title", "travel linked second");
        secondPayload.put("travelPlanId", 702L);
        secondPayload.put("travelRecordId", 1702L);

        mockMvc.perform(put("/api/entries/{id}", entry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(secondPayload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.travelPlanId").value(702))
                .andExpect(jsonPath("$.travelRecordId").value(1702));

        MvcResult historyResult = mockMvc.perform(get("/api/entries/history")
                        .session(hanaSession)
                        .param("page", "0")
                        .param("size", "1"))
                .andExpect(status().isOk())
                .andReturn();
        Long historyId = objectMapper.readTree(historyResult.getResponse().getContentAsString())
                .get("content")
                .get(0)
                .get("id")
                .asLong();

        mockMvc.perform(post("/api/entries/history/{historyId}/restore", historyId)
                        .with(csrf())
                        .session(hanaSession))
                .andExpect(status().isOk());

        LedgerEntry restored = ledgerEntryRepository.findById(entry.getId()).orElseThrow();
        assertThat(restored.getTitle()).isEqualTo("travel linked first");
        assertThat(restored.getTravelPlanId()).isEqualTo(701L);
        assertThat(restored.getTravelRecordId()).isEqualTo(1701L);
    }

    @Test
    @Transactional
    void incomeEntryUpdateAllowsBlankPaymentMethod() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate entryDate = LocalDate.of(2041, 5, 13);

        PaymentMethod originalPayment = savePaymentMethod(hana, "income-update-original-payment-2041", false);
        CategoryGroup incomeGroup = saveCategoryGroup(hana, "income-update-group-2041", true, EntryType.INCOME);
        CategoryDetail incomeDetail = saveCategoryDetail(incomeGroup, "income-update-detail-2041", true);
        LedgerEntry entry = saveLedgerEntry(hana, entryDate, "income update original", originalPayment, incomeGroup, incomeDetail);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("entryDate", entryDate.toString());
        payload.put("entryTime", "00:00");
        payload.put("title", "income update without payment");
        payload.put("memo", null);
        payload.put("amount", "3300");
        payload.put("entryType", "INCOME");
        payload.put("categoryGroupId", incomeGroup.getId());
        payload.put("categoryDetailId", incomeDetail.getId());
        payload.put("paymentMethodId", null);

        mockMvc.perform(put("/api/entries/{id}", entry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.entryType").value("INCOME"))
                .andExpect(jsonPath("$.paymentMethodName").value("-"));
    }

    @Test
    @Transactional
    void expenseEntryUpdateRequiresPaymentMethod() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate entryDate = LocalDate.of(2041, 5, 14);

        PaymentMethod originalPayment = savePaymentMethod(hana, "expense-update-original-payment-2041", true);
        CategoryGroup expenseGroup = saveCategoryGroup(hana, "expense-update-group-2041", true, EntryType.EXPENSE);
        CategoryDetail expenseDetail = saveCategoryDetail(expenseGroup, "expense-update-detail-2041", true);
        LedgerEntry entry = saveLedgerEntry(hana, entryDate, "expense update original", originalPayment, expenseGroup, expenseDetail);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("entryDate", entryDate.toString());
        payload.put("entryTime", "00:00");
        payload.put("title", "expense update without payment");
        payload.put("memo", null);
        payload.put("amount", "3300");
        payload.put("entryType", "EXPENSE");
        payload.put("categoryGroupId", expenseGroup.getId());
        payload.put("categoryDetailId", expenseDetail.getId());
        payload.put("paymentMethodId", null);

        mockMvc.perform(put("/api/entries/{id}", entry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isBadRequest());
    }

    @Test
    @Transactional
    void expenseEntryUpdateAcceptsTimeWithSecondsFromSearchRows() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate entryDate = LocalDate.of(2041, 5, 15);

        PaymentMethod payment = savePaymentMethod(hana, "expense-update-time-card-2041", true);
        CategoryGroup group = saveCategoryGroup(hana, "expense-update-time-group-2041", true, EntryType.EXPENSE);
        CategoryDetail detail = saveCategoryDetail(group, "expense-update-time-detail-2041", true);
        LedgerEntry entry = saveLedgerEntry(hana, entryDate, "expense update time original", payment, group, detail);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("entryDate", entryDate.toString());
        payload.put("entryTime", "19:00:00");
        payload.put("title", "expense update accepts seconds");
        payload.put("memo", "");
        payload.put("amount", "31000");
        payload.put("entryType", "EXPENSE");
        payload.put("categoryGroupId", group.getId());
        payload.put("categoryDetailId", detail.getId());
        payload.put("paymentMethodId", payment.getId());

        mockMvc.perform(put("/api/entries/{id}", entry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("expense update accepts seconds"))
                .andExpect(jsonPath("$.entryTime").value("19:00"));
    }

    @Test
    @Transactional
    void expenseEntrySearchEditCanChangeTitleCategoryPaymentAndAmount() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate entryDate = LocalDate.of(2041, 5, 16);

        PaymentMethod originalPayment = savePaymentMethod(hana, "search-edit-original-card-2041", true);
        PaymentMethod updatedPayment = savePaymentMethod(hana, "search-edit-family-card-2041", true);
        CategoryGroup originalGroup = saveCategoryGroup(hana, "search-edit-original-group-2041", true, EntryType.EXPENSE);
        CategoryGroup foodGroup = saveCategoryGroup(hana, "search-edit-food-group-2041", true, EntryType.EXPENSE);
        CategoryDetail originalDetail = saveCategoryDetail(originalGroup, "search-edit-original-detail-2041", true);
        CategoryDetail convenienceDetail = saveCategoryDetail(foodGroup, "search-edit-convenience-detail-2041", true);
        LedgerEntry entry = saveLedgerEntry(hana, entryDate, "search edit original", originalPayment, originalGroup, originalDetail);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("entryDate", "2041-05-16");
        payload.put("entryTime", "09:04");
        payload.put("title", "편의점 : 얼음컵, 비타민123");
        payload.put("memo", "");
        payload.put("amount", "3280");
        payload.put("entryType", "EXPENSE");
        payload.put("categoryGroupId", foodGroup.getId());
        payload.put("categoryDetailId", convenienceDetail.getId());
        payload.put("paymentMethodId", updatedPayment.getId());

        mockMvc.perform(put("/api/entries/{id}", entry.getId())
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("편의점 : 얼음컵, 비타민123"))
                .andExpect(jsonPath("$.entryTime").value("09:04"))
                .andExpect(jsonPath("$.amount").value(3280))
                .andExpect(jsonPath("$.categoryGroupId").value(foodGroup.getId()))
                .andExpect(jsonPath("$.categoryDetailId").value(convenienceDetail.getId()))
                .andExpect(jsonPath("$.paymentMethodId").value(updatedPayment.getId()));

        mockMvc.perform(get("/api/entries/history")
                        .session(hanaSession)
                        .param("page", "0")
                        .param("size", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].action").value("UPDATE"))
                .andExpect(jsonPath("$.content[0].entryCount").value(1));
    }

    @Test
    @Transactional
    void searchEntriesCanFilterOtherInactiveClassifications() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate searchDate = LocalDate.of(2041, 3, 15);

        PaymentMethod activePayment = savePaymentMethod(hana, "active-card-2041", true);
        PaymentMethod inactivePayment = savePaymentMethod(hana, "inactive-card-2041", false);
        CategoryGroup activeGroup = saveCategoryGroup(hana, "active-group-2041", true);
        CategoryGroup inactiveGroup = saveCategoryGroup(hana, "inactive-group-2041", false);
        CategoryDetail activeDetail = saveCategoryDetail(activeGroup, "active-detail-2041", true);
        CategoryDetail inactiveDetail = saveCategoryDetail(activeGroup, "inactive-detail-2041", false);

        saveLedgerEntry(hana, searchDate, "normal active row", activePayment, activeGroup, activeDetail);
        saveLedgerEntry(hana, searchDate, "other payment row", inactivePayment, activeGroup, activeDetail);
        saveLedgerEntry(hana, searchDate, "other group row", activePayment, inactiveGroup, null);
        saveLedgerEntry(hana, searchDate, "other detail row", activePayment, activeGroup, inactiveDetail);
        saveLedgerEntry(hana, searchDate, "empty detail row", activePayment, activeGroup, null);

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("paymentMethodOther", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.count").value(1))
                .andExpect(jsonPath("$.content[0].title").value("other payment row"));

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("categoryGroupOther", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.count").value(1))
                .andExpect(jsonPath("$.content[0].title").value("other group row"));

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("categoryDetailOther", "true")
                        .param("sortBy", "DATE_ASC"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.count").value(3))
                .andExpect(jsonPath("$.content[*].title", org.hamcrest.Matchers.containsInAnyOrder(
                        "other group row",
                        "other detail row",
                        "empty detail row"
                )));
    }

    @Test
    @Transactional
    void searchEntriesCanFindKeywordInsideTitle() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate searchDate = LocalDate.of(2041, 6, 18);

        PaymentMethod payment = savePaymentMethod(hana, "keyword-card-2041", true);
        CategoryGroup group = saveCategoryGroup(hana, "keyword-group-2041", true);
        CategoryDetail detail = saveCategoryDetail(group, "keyword-detail-2041", true);
        String keyword = "\uD0B5\uC628";
        String prefixTitle = "\uD0B5\uC628\uD5E4\uC5B4 \uBA64\uBC84\uC2ED \uACE8\uB4DC \uAD6C\uB9E4";
        String infixTitle = "\uD5E4\uC5B4 - \uD0B5\uC628\uD5E4\uC5B4 \uD68C\uC6D0\uAD8C";

        saveLedgerEntry(hana, searchDate, prefixTitle, payment, group, detail);
        saveLedgerEntry(hana, searchDate, infixTitle, payment, group, detail);
        saveLedgerEntry(hana, searchDate, "\uD5E4\uC5B4 \uCEE4\uD2B8", payment, group, detail);

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("keyword", keyword)
                        .param("sortBy", "DATE_ASC"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.count").value(2))
                .andExpect(jsonPath("$.content[*].title", org.hamcrest.Matchers.containsInAnyOrder(
                        prefixTitle,
                        infixTitle
                )));
    }

    @Test
    @Transactional
    void searchEntriesSupportsComposedKeywordExpression() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        LocalDate searchDate = LocalDate.of(2041, 7, 20);

        PaymentMethod payment = savePaymentMethod(hana, "search-expression-card-2041", true);
        CategoryGroup group = saveCategoryGroup(hana, "search-expression-group-2041", true);
        CategoryDetail detail = saveCategoryDetail(group, "search-expression-detail-2041", true);
        String naverCpu = "\uB124\uC774\uBC84 \uD560\uC778 \uCEF4\uD4E8\uD130 CPU \uBD80\uD488";
        String naverCanceled = "\uB124\uC774\uBC84 \uCEF4\uD4E8\uD130 \uC8FC\uBB38 \uCDE8\uC18C";
        String coupangCpu = "\uCFE0\uD321 \uCEF4\uD4E8\uD130 CPU \uBD80\uD488";
        String naverGrocery = "\uB124\uC774\uBC84 \uC7A5\uBCF4\uAE30";

        saveLedgerEntry(hana, searchDate, naverCpu, payment, group, detail);
        saveLedgerEntry(hana, searchDate, naverCanceled, payment, group, detail);
        saveLedgerEntry(hana, searchDate, coupangCpu, payment, group, detail);
        saveLedgerEntry(hana, searchDate, naverGrocery, payment, group, detail);

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("keyword", "\uB124\uC774\uBC84 + \uCEF4\uD4E8\uD130")
                        .param("sortBy", "DATE_ASC"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.count").value(2))
                .andExpect(jsonPath("$.content[*].title", org.hamcrest.Matchers.containsInAnyOrder(
                        naverCpu,
                        naverCanceled
                )));

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("keyword", "\uB124\uC774\uBC84 -\uCDE8\uC18C"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.count").value(2))
                .andExpect(jsonPath("$.content[*].title", org.hamcrest.Matchers.containsInAnyOrder(
                        naverCpu,
                        naverGrocery
                )));

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("keyword", "\uB124\uC774\uBC84 + (CPU | \uC7A5\uBCF4\uAE30)"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.count").value(2))
                .andExpect(jsonPath("$.content[*].title", org.hamcrest.Matchers.containsInAnyOrder(
                        naverCpu,
                        naverGrocery
                )));

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("keyword", "\uB124\uC774\uBC84 \uCEF4\uD4E8\uD130"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.count").value(2));

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("keyword", "\uB124\uC774\uBC84 \uCEF4\uD4E8\uD130")
                        .param("keywordSpaceAnd", "false"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.count").value(1))
                .andExpect(jsonPath("$.content[0].title").value(naverCanceled));

        mockMvc.perform(get("/api/entries/search")
                        .session(hanaSession)
                        .param("from", searchDate.toString())
                        .param("to", searchDate.toString())
                        .param("keyword", "\uB124\uC774\uBC84 + (\uCEF4\uD4E8\uD130 |"))
                .andExpect(status().isBadRequest());
    }

    @Test
    @Transactional
    void advancedSearchUsesSharedFilteringPaginationAndOwnerScope() throws Exception {
        MockHttpSession session = loginAndGetSession("hana", false);
        AppUser hana = appUserRepository.findByLoginId("hana").orElseThrow();
        AppUser minsu = appUserRepository.findByLoginId("minsu").orElseThrow();
        LocalDate day = LocalDate.of(2042, 7, 21);
        PaymentMethod payment = savePaymentMethod(hana, "advanced-card-2042", true);
        CategoryGroup group = saveCategoryGroup(hana, "advanced-hobby-2042", true);
        CategoryDetail detail = saveCategoryDetail(group, "advanced-detail-2042", true);
        saveLedgerEntry(hana, day, "alpha C++", payment, group, detail);
        saveLedgerEntry(hana, day, "alpha Claude C++", payment, group, detail);
        saveLedgerEntry(hana, day, "beta C++", payment, group, detail);
        saveLedgerEntry(hana, day, "beta alone", payment, group, detail);
        saveLedgerEntry(hana, day, "beta Claude C++", payment, group, detail);
        LedgerEntry deleted = saveLedgerEntry(hana, day, "alpha deleted C++", payment, group, detail);
        deleted.setDeletedAt(java.time.LocalDateTime.now());
        ledgerEntryRepository.saveAndFlush(deleted);
        PaymentMethod otherPayment = savePaymentMethod(minsu, "advanced-other-card-2042", true);
        CategoryGroup otherGroup = saveCategoryGroup(minsu, "advanced-hobby-other-2042", true);
        saveLedgerEntry(minsu, day, "alpha C++", otherPayment, otherGroup, null);
        String body = """
            {"from":"2042-07-21","to":"2042-07-21","size":1,
             "fields":["TITLE","CATEGORY_GROUP"],
             "conditions":[{"kind":"INCLUDE","keyword":"alpha"},
               {"kind":"EXCLUDE","keyword":"Claude"},{"kind":"AND","keyword":"hobby"},
               {"kind":"OR","keyword":"beta"},{"kind":"AND","keyword":"C++"}]}
            """;
        mockMvc.perform(post("/api/entries/search").with(csrf()).session(session)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.count").value(2))
                .andExpect(jsonPath("$.summary.expense").value(2000))
                .andExpect(jsonPath("$.totalPages").value(2))
                .andExpect(jsonPath("$.totalElements").value(2)).andExpect(jsonPath("$.content.length()").value(1));
        mockMvc.perform(post("/api/entries/search").with(csrf()).session(session)
                        .contentType(MediaType.APPLICATION_JSON).content(body.replace("\"size\":1", "\"size\":1,\"page\":1")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.count").value(2))
                .andExpect(jsonPath("$.content.length()").value(1));
        mockMvc.perform(post("/api/entries/search").with(csrf()).session(session)
                        .contentType(MediaType.APPLICATION_JSON).content(body.replace("\"TITLE\",\"CATEGORY_GROUP\"", "\"TITLE\"")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.count").value(1));
        mockMvc.perform(get("/api/entries/search").session(session).param("from", day.toString())
                        .param("to", day.toString()).param("keyword", "alpha"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.summary.count").value(2));
        mockMvc.perform(post("/api/entries/search").session(session)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
    }

    @Test
    @Transactional
    void advancedSearchRejectsInvalidConditionsAndJson() throws Exception {
        MockHttpSession session = loginAndGetSession("hana", false);
        for (String body : List.of(
                "{\"conditions\":[{\"kind\":\"INCLUDE\",\"keyword\":\"a\"}]}",
                "{\"conditions\":[{\"kind\":\"INCLUDE\",\"keyword\":\"a\"},{\"kind\":\"AND\",\"keyword\":\" \"}],\"fields\":[\"TITLE\"]}",
                "{\"conditions\":[{\"kind\":\"INCLUDE\",\"keyword\":\"a\"},{\"kind\":\"AND\",\"keyword\":\"b\"}],\"fields\":[]}",
                "{\"conditions\":[{\"kind\":\"INCLUDE\",\"keyword\":\"a\"},{\"kind\":\"X\",\"keyword\":\"b\"}]}",
                "{\"conditions\":{}}", "{\"entryType\":\"UNKNOWN\"}")) {
            mockMvc.perform(post("/api/entries/search").with(csrf()).session(session)
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isBadRequest());
        }
    }

    @Test
    @Transactional
    void managementRejectsDuplicateClassificationNames() throws Exception {
        MockHttpSession hanaSession = loginAndGetSession("hana", false);

        Map<String, Object> groupPayload = new LinkedHashMap<>();
        groupPayload.put("name", "duplicate-management-group-2042");
        groupPayload.put("entryType", "EXPENSE");
        groupPayload.put("displayOrder", 0);

        MvcResult groupResult = mockMvc.perform(post("/api/categories/groups")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(groupPayload)))
                .andExpect(status().isOk())
                .andReturn();

        Long groupId = objectMapper.readTree(groupResult.getResponse().getContentAsString()).get("id").asLong();

        mockMvc.perform(post("/api/categories/groups")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(groupPayload)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("이미 있는 분류입니다."));

        Map<String, Object> detailPayload = new LinkedHashMap<>();
        detailPayload.put("groupId", groupId);
        detailPayload.put("name", "duplicate-management-detail-2042");
        detailPayload.put("displayOrder", 0);

        mockMvc.perform(post("/api/categories/details")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(detailPayload)))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/categories/details")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(detailPayload)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("이미 있는 분류입니다."));

        Map<String, Object> paymentPayload = new LinkedHashMap<>();
        paymentPayload.put("name", "duplicate-management-payment-2042");
        paymentPayload.put("kind", "CARD");
        paymentPayload.put("displayOrder", 0);

        mockMvc.perform(post("/api/payment-methods")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(paymentPayload)))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/payment-methods")
                        .with(csrf())
                        .session(hanaSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(paymentPayload)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("이미 있는 결제수단입니다."));
    }

    private PaymentMethod savePaymentMethod(AppUser owner, String name, boolean active) {
        PaymentMethod paymentMethod = new PaymentMethod();
        paymentMethod.setOwner(owner);
        paymentMethod.setName(name);
        paymentMethod.setKind(PaymentMethodKind.CARD);
        paymentMethod.setDisplayOrder(0);
        paymentMethod.setActive(active);
        return paymentMethodRepository.save(paymentMethod);
    }

    private CategoryGroup saveCategoryGroup(AppUser owner, String name, boolean active) {
        return saveCategoryGroup(owner, name, active, EntryType.EXPENSE);
    }

    private CategoryGroup saveCategoryGroup(AppUser owner, String name, boolean active, EntryType entryType) {
        CategoryGroup group = new CategoryGroup();
        group.setOwner(owner);
        group.setName(name);
        group.setEntryType(entryType);
        group.setDisplayOrder(0);
        group.setActive(active);
        return categoryGroupRepository.save(group);
    }

    private CategoryDetail saveCategoryDetail(CategoryGroup group, String name, boolean active) {
        CategoryDetail detail = new CategoryDetail();
        detail.setGroup(group);
        detail.setName(name);
        detail.setDisplayOrder(0);
        detail.setActive(active);
        return categoryDetailRepository.save(detail);
    }

    private LedgerEntry saveLedgerEntry(
            AppUser owner,
            LocalDate entryDate,
            String title,
            PaymentMethod paymentMethod,
            CategoryGroup categoryGroup,
            CategoryDetail categoryDetail
    ) {
        LedgerEntry entry = new LedgerEntry();
        entry.setOwner(owner);
        entry.setEntryDate(entryDate);
        entry.setTitle(title);
        entry.setAmount(new java.math.BigDecimal("1000"));
        entry.setEntryType(categoryGroup.getEntryType());
        entry.setPaymentMethod(paymentMethod);
        entry.setCategoryGroup(categoryGroup);
        entry.setCategoryDetail(categoryDetail);
        return ledgerEntryRepository.save(entry);
    }

    private MockHttpSession loginAndGetSession(String loginId, boolean rememberDevice) throws Exception {
        MvcResult result = login(loginId, rememberDevice);
        MockHttpSession session = (MockHttpSession) result.getRequest().getSession(false);
        assertThat(session).isNotNull();
        return session;
    }

    private Cookie loginAndGetRememberMeCookie(String loginId) throws Exception {
        MvcResult result = login(loginId, true);
        return result.getResponse().getCookie("CALEN_REMEMBER_ME");
    }

    private MvcResult login(String loginId, boolean rememberDevice) throws Exception {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("loginId", loginId);
        payload.put("password", "test1234");
        payload.put("secondaryPin", "hana".equals(loginId) ? "12345678" : "87654321");
        payload.put("rememberDevice", rememberDevice);

        return mockMvc.perform(post("/api/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.loginId").value(loginId))
                .andReturn();
    }
}
