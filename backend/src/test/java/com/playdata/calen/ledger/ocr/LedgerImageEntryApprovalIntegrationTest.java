package com.playdata.calen.ledger.ocr;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.account.service.AppUserService;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.NotFoundException;
import com.playdata.calen.ledger.application.port.out.LedgerImageStoragePort;
import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.domain.LedgerImageAnalysisRequest;
import com.playdata.calen.ledger.domain.LedgerImageAnalysisStatus;
import com.playdata.calen.ledger.domain.model.LedgerImageStorageData;
import com.playdata.calen.ledger.dto.LedgerEntryRequest;
import com.playdata.calen.ledger.dto.LedgerEntryResponse;
import com.playdata.calen.ledger.dto.LedgerSplitPaymentRequest;
import com.playdata.calen.ledger.repository.CategoryGroupRepository;
import com.playdata.calen.ledger.repository.LedgerImageAnalysisRequestRepository;
import com.playdata.calen.ledger.repository.PaymentMethodRepository;
import com.playdata.calen.ledger.service.LedgerEntryService;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "app.seed.enabled=false",
        "spring.datasource.url=jdbc:h2:mem:receipt-approval-${random.uuid};MODE=MySQL;LOCK_TIMEOUT=10000;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="
})
@AutoConfigureMockMvc
class LedgerImageEntryApprovalIntegrationTest {
    private static final LocalDate DATE = LocalDate.of(2026, 10, 20);
    @Autowired AppUserService users;
    @Autowired LedgerImageEntryApprovalService approvals;
    @Autowired LedgerOcrService images;
    @Autowired LedgerEntryService ledger;
    @Autowired LedgerImageAnalysisRequestRepository histories;
    @Autowired CategoryGroupRepository groups;
    @Autowired PaymentMethodRepository payments;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @MockitoBean LedgerImageStoragePort storage;

    @Test void approvingTheSameReceiptAgainDoesNotSaveItTwice() {
        Fixture f = fixture(2);
        var first = approvals.approve(f.id(), f.historyId(), 0, entry(f, "점심"));
        assertThat(first.alreadyApproved()).isFalse();
        assertThat(first.entry().title()).isEqualTo("점심");
        assertThat(first.history().result().approvedEntryIndexes()).containsExactly(0);
        assertThat(first.history().result().approvedEntryIds()).containsExactly(first.entry().id());

        var again = approvals.approve(f.id(), f.historyId(), 0, entry(f, "고친 제목"));
        assertThat(again.alreadyApproved()).isTrue();
        assertThat(again.entry()).isNull();
        assertThat(again.history().result().approvedEntryIndexes()).containsExactly(0);
        assertThat(titles(f)).containsExactly("점심");

        // Another entry on the same receipt is a different purchase.
        assertThat(approvals.approve(f.id(), f.historyId(), 1, entry(f, "커피")).alreadyApproved()).isFalse();
        assertThat(titles(f)).containsExactlyInAnyOrder("점심", "커피");
    }

    @Test void twoDevicesApprovingTogetherStoreOneEntry() throws Exception {
        Fixture f = fixture(1);
        var start = new CountDownLatch(1);
        var pool = Executors.newFixedThreadPool(4);
        try {
            var work = java.util.stream.IntStream.range(0, 4).mapToObj(index -> pool.submit(() -> {
                start.await(5, TimeUnit.SECONDS);
                return approvals.approve(f.id(), f.historyId(), 0, entry(f, "동시 승인")).alreadyApproved();
            })).toList();
            start.countDown();
            int created = 0;
            for (var result : work) if (!result.get(20, TimeUnit.SECONDS)) created++;
            assertThat(created).isEqualTo(1);
            assertThat(titles(f)).containsExactly("동시 승인");
        } finally { pool.shutdownNow(); }
    }

    @Test void aDeletedEntryCanBeApprovedAgainAndKeepsEachEntryPaired() {
        Fixture f = fixture(2);
        Long first = approvals.approve(f.id(), f.historyId(), 0, entry(f, "점심")).entry().id();
        Long second = approvals.approve(f.id(), f.historyId(), 1, entry(f, "커피")).entry().id();
        ledger.delete(f.id(), first, true);

        var restored = approvals.approve(f.id(), f.historyId(), 0, entry(f, "다시 저장"));
        assertThat(restored.alreadyApproved()).isFalse();
        assertThat(restored.history().result().approvedEntryIndexes()).containsExactly(0, 1);
        assertThat(restored.history().result().approvedEntryIds()).containsExactly(restored.entry().id(), second);
        assertThat(approvals.approve(f.id(), f.historyId(), 0, entry(f, "또 저장")).alreadyApproved()).isTrue();

        ledger.delete(f.id(), second, false);
        assertThat(approvals.approve(f.id(), f.historyId(), 1, entry(f, "커피 다시")).alreadyApproved()).isFalse();
        assertThat(titles(f)).containsExactlyInAnyOrder("다시 저장", "커피 다시");
    }

    @Test void aReceiptApprovedByAnOlderScreenIsAlsoProtected() {
        Fixture f = fixture(1);
        Long entryId = ledger.create(f.id(), entry(f, "이전 화면")).id();
        images.markHistoryEntryApproved(f.id(), f.historyId(), 0, entryId);
        assertThat(approvals.approve(f.id(), f.historyId(), 0, entry(f, "새 화면")).alreadyApproved()).isTrue();

        Fixture withoutId = fixture(1);
        images.markHistoryEntryApproved(withoutId.id(), withoutId.historyId(), 0, null);
        assertThat(approvals.approve(withoutId.id(), withoutId.historyId(), 0, entry(withoutId, "새 화면")).alreadyApproved()).isTrue();
        assertThat(titles(withoutId)).isEmpty();
    }

    @Test void aRejectedEntryLeavesNeitherAnEntryNorAnApproval() {
        Fixture f = fixture(1); Fixture other = fixture(1);
        var noPayment = new LedgerEntryRequest(DATE, null, "결제수단 없음", null, new BigDecimal("1000"), null, null, null,
                EntryType.EXPENSE, f.groupId(), null, null, null, null);
        assertThatThrownBy(() -> approvals.approve(f.id(), f.historyId(), 0, noPayment)).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> approvals.approve(f.id(), f.historyId(), 1, entry(f, "없는 후보"))).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> approvals.approve(f.id(), other.historyId(), 0, entry(f, "남의 영수증"))).isInstanceOf(NotFoundException.class);
        assertThat(titles(f)).isEmpty();
        assertThat(images.getHistory(f.id(), f.historyId()).result().approvedEntryIndexes()).isNullOrEmpty();
        assertThat(approvals.approve(f.id(), f.historyId(), 0, entry(f, "고쳐서 저장")).alreadyApproved()).isFalse();
    }

    @Test void httpApprovalSavesOnceForTheSignedInOwner() throws Exception {
        Fixture f = fixture(1);
        String path = "/api/ledger/image-analysis/history/" + f.historyId() + "/entries/0/ledger-entry";
        for (boolean already : List.of(false, true)) {
            mvc.perform(post(path).with(user(AppUserPrincipal.from(f.owner()))).with(csrf())
                            .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(entry(f, "점심"))))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.alreadyApproved").value(already))
                    .andExpect(jsonPath("$.history.result.approvedEntryIndexes[0]").value(0));
        }
        assertThat(titles(f)).containsExactly("점심");
    }

    @Test void aSavedEntryShowsItsReceiptUntilThePhotoIsDeleted() {
        Fixture f = withPhoto(fixture(2));
        var saved = approvals.approve(f.id(), f.historyId(), 0, entry(f, "점심")).entry();
        assertThat(saved.receiptAnalysisId()).isEqualTo(f.historyId());
        Long trashed = approvals.approve(f.id(), f.historyId(), 1, entry(f, "커피")).entry().id();
        ledger.create(f.id(), entry(f, "직접 입력"));
        assertThat(ledger.getEntries(f.id(), DATE, DATE)).extracting(LedgerEntryResponse::title, LedgerEntryResponse::receiptAnalysisId)
                .containsExactlyInAnyOrder(tuple("점심", f.historyId()), tuple("커피", f.historyId()), tuple("직접 입력", null));

        // Editing the entry keeps the photo, and deleting one entry leaves the photo for the other.
        assertThat(ledger.update(f.id(), saved.id(), entry(f, "고친 점심")).receiptAnalysisId()).isEqualTo(f.historyId());
        ledger.delete(f.id(), trashed, false);
        assertThat(images.getHistory(f.id(), f.historyId()).imageAvailable()).isTrue();

        images.deleteHistory(f.id(), f.historyId());
        assertThat(ledger.getEntries(f.id(), DATE, DATE)).extracting(LedgerEntryResponse::title, LedgerEntryResponse::receiptAnalysisId)
                .containsExactlyInAnyOrder(tuple("고친 점심", null), tuple("직접 입력", null));
        assertThat(ledger.restore(f.id(), trashed).receiptAnalysisId()).isNull();
    }

    @Test void anAnalysisWithoutAStoredPhotoIsNotLinked() {
        Fixture f = fixture(1);
        assertThat(approvals.approve(f.id(), f.historyId(), 0, entry(f, "사진 없음")).entry().receiptAnalysisId()).isNull();
    }

    @Test void everyPartOfASplitPaymentShowsTheSameReceipt() {
        Fixture f = withPhoto(fixture(1));
        var methods = payments.findAllByOwnerIdAndActiveTrueOrderByDisplayOrderAscIdAsc(f.id());
        var parts = ledger.createSplitPayment(f.id(), new LedgerSplitPaymentRequest(UUID.randomUUID(), entry(f, "나눠 낸 점심"), List.of(
                new LedgerSplitPaymentRequest.Part(methods.get(0).getId(), new BigDecimal("5000"), null),
                new LedgerSplitPaymentRequest.Part(methods.get(1).getId(), new BigDecimal("7000"), null))));
        images.markHistoryEntryApproved(f.id(), f.historyId(), 0, parts.get(0).id());
        assertThat(ledger.getEntries(f.id(), DATE, DATE)).hasSize(2)
                .allSatisfy(part -> assertThat(part.receiptAnalysisId()).isEqualTo(f.historyId()));
    }

    @Test void anotherUserCanNeitherSeeNorLinkTheReceipt() throws Exception {
        Fixture f = withPhoto(fixture(1)); Fixture other = withPhoto(fixture(1));
        when(storage.load(any(), any(), any())).thenReturn(new LedgerImageStorageData.StoredImageContent(new byte[] {1}, "image/jpeg", "receipt.jpg"));
        Long entryId = approvals.approve(f.id(), f.historyId(), 0, entry(f, "점심")).entry().id();
        String path = "/api/ledger/image-analysis/history/" + f.historyId() + "/image";
        mvc.perform(get(path).with(user(AppUserPrincipal.from(f.owner())))).andExpect(status().isOk());
        mvc.perform(get(path).with(user(AppUserPrincipal.from(other.owner())))).andExpect(status().is4xxClientError());
        mvc.perform(get(path)).andExpect(status().is4xxClientError());

        images.markHistoryEntryApproved(other.id(), other.historyId(), 0, entryId);
        assertThat(ledger.getEntry(f.id(), entryId).receiptAnalysisId()).isEqualTo(f.historyId());
        assertThatThrownBy(() -> images.deleteHistory(other.id(), f.historyId())).isInstanceOf(NotFoundException.class);
        images.deleteHistory(other.id(), other.historyId());
        assertThat(ledger.getEntry(f.id(), entryId).receiptAnalysisId()).isEqualTo(f.historyId());
    }

    private Fixture withPhoto(Fixture f) {
        var history = histories.findById(f.historyId()).orElseThrow();
        history.setImageObjectKey("receipts/" + f.historyId() + ".jpg");
        histories.saveAndFlush(history);
        return f;
    }

    private List<String> titles(Fixture f) {
        return ledger.getEntries(f.id(), DATE, DATE).stream().map(item -> item.title()).toList();
    }

    private LedgerEntryRequest entry(Fixture f, String title) {
        return new LedgerEntryRequest(DATE, null, title, null, new BigDecimal("12000"), null, null, null,
                EntryType.EXPENSE, f.groupId(), null, f.paymentId(), null, null);
    }

    private Fixture fixture(int suggestions) {
        AppUser owner = users.registerUser("receipt" + UUID.randomUUID().toString().replace("-", ""), "테스트", "test-password", "12345678");
        var group = groups.findAllByOwnerIdAndEntryTypeAndActiveTrueOrderByDisplayOrderAscIdAsc(owner.getId(), EntryType.EXPENSE).get(0);
        var payment = payments.findAllByOwnerIdAndActiveTrueOrderByDisplayOrderAscIdAsc(owner.getId()).get(0);
        var history = new LedgerImageAnalysisRequest();
        history.setOwner(owner);
        history.setStatus(LedgerImageAnalysisStatus.COMPLETED);
        history.setFileName("receipt.jpg");
        history.setResultJson("{\"analysisStatus\":\"COMPLETED\",\"suggestedEntries\":["
                + String.join(",", java.util.Collections.nCopies(suggestions, "{\"title\":\"AI 제목\",\"amount\":12000}")) + "]}");
        return new Fixture(owner, owner.getId(), group.getId(), payment.getId(), histories.saveAndFlush(history).getId());
    }

    private record Fixture(AppUser owner, Long id, Long groupId, Long paymentId, Long historyId) { }
}
