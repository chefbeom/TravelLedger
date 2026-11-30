package com.playdata.calen.ledger.web;

import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.ledger.dto.LedgerCsvExportRequest;
import com.playdata.calen.ledger.dto.LedgerEntryBulkUpdateRequest;
import com.playdata.calen.ledger.dto.LedgerEntryBulkUpdateResponse;
import com.playdata.calen.ledger.dto.LedgerEntryChangeHistoryDetailResponse;
import com.playdata.calen.ledger.dto.LedgerEntryChangeHistoryPageResponse;
import com.playdata.calen.ledger.dto.LedgerEntryDateRangeResponse;
import com.playdata.calen.ledger.dto.LedgerEntryPageResponse;
import com.playdata.calen.ledger.dto.LedgerEntryRequest;
import com.playdata.calen.ledger.dto.LedgerAdjustmentGroupResponse;
import com.playdata.calen.ledger.dto.LedgerEntryResponse;
import com.playdata.calen.ledger.dto.LedgerSplitPaymentRequest;
import com.playdata.calen.ledger.dto.LedgerSplitPaymentUpdateRequest;
import com.playdata.calen.ledger.dto.LedgerAdjustmentRequest;
import com.playdata.calen.ledger.dto.LedgerEntrySearchPageResponse;
import com.playdata.calen.ledger.dto.LedgerAdvancedSearchRequest;
import com.playdata.calen.ledger.dto.LedgerExchangeRateResponse;
import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.service.LedgerEntryService;
import com.playdata.calen.ledger.service.LedgerAdjustmentService;
import jakarta.validation.Valid;
import java.math.BigDecimal;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.http.converter.HttpMessageNotReadableException;
import java.util.Map;

@RestController
@RequestMapping("/api/entries")
@RequiredArgsConstructor
public class LedgerEntryController {

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String, String>> invalidRequestBody(HttpMessageNotReadableException exception) {
        return ResponseEntity.badRequest().body(Map.of("message", "요청 데이터의 형식을 확인해 주세요."));
    }

    private final LedgerEntryService ledgerEntryService;
    private final LedgerAdjustmentService ledgerAdjustmentService;

    @GetMapping
    public List<LedgerEntryResponse> getEntries(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to
    ) {
        return ledgerEntryService.getEntries(currentUser.userId(), from, to);
    }

    @GetMapping("/search")
    public LedgerEntrySearchPageResponse searchEntries(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) EntryType entryType,
            @RequestParam(required = false) Long paymentMethodId,
            @RequestParam(required = false) Long categoryGroupId,
            @RequestParam(required = false) Long categoryDetailId,
            @RequestParam(defaultValue = "false") boolean paymentMethodOther,
            @RequestParam(defaultValue = "false") boolean categoryGroupOther,
            @RequestParam(defaultValue = "false") boolean categoryDetailOther,
            @RequestParam(required = false) BigDecimal minAmount,
            @RequestParam(required = false) BigDecimal maxAmount,
            @RequestParam(defaultValue = "true") boolean keywordSpaceAnd,
            @RequestParam(defaultValue = "DATE_DESC") String sortBy,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "100") int size
    ) {
        return ledgerEntryService.searchEntries(
                currentUser.userId(),
                from,
                to,
                keyword,
                entryType,
                paymentMethodId,
                categoryGroupId,
                categoryDetailId,
                paymentMethodOther,
                categoryGroupOther,
                categoryDetailOther,
                minAmount,
                maxAmount,
                keywordSpaceAnd,
                sortBy,
                page,
                size
        );
    }

    @PostMapping("/search")
    public LedgerEntrySearchPageResponse advancedSearchEntries(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestBody LedgerAdvancedSearchRequest request
    ) {
        return ledgerEntryService.advancedSearchEntries(currentUser.userId(), request);
    }

    @GetMapping("/date-range")
    public LedgerEntryDateRangeResponse getEntryDateRange(
            @AuthenticationPrincipal AppUserPrincipal currentUser
    ) {
        return ledgerEntryService.getEntryDateRange(currentUser.userId());
    }

    @GetMapping("/exchange-rate")
    public LedgerExchangeRateResponse getExchangeRate(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam String currencyCode,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate entryDate,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) LocalDateTime entryDateTime
    ) {
        return ledgerEntryService.getExchangeRate(currentUser.userId(), currencyCode, entryDate, entryDateTime);
    }

    @GetMapping("/history")
    public LedgerEntryChangeHistoryPageResponse getChangeHistories(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size
    ) {
        return ledgerEntryService.getChangeHistories(currentUser.userId(), page, size);
    }

    @GetMapping("/history/{historyId}")
    public LedgerEntryChangeHistoryDetailResponse getChangeHistory(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long historyId
    ) {
        return ledgerEntryService.getChangeHistory(currentUser.userId(), historyId);
    }

    @PostMapping("/history/{historyId}/restore")
    public LedgerEntryChangeHistoryDetailResponse restoreChangeHistory(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long historyId
    ) {
        return ledgerEntryService.restoreChangeHistory(currentUser.userId(), historyId);
    }

    @GetMapping("/trash")
    public LedgerEntryPageResponse getDeletedEntries(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "100") int size
    ) {
        return ledgerEntryService.getDeletedEntries(currentUser.userId(), page, size);
    }

    @DeleteMapping("/trash")
    public void emptyTrash(
            @AuthenticationPrincipal AppUserPrincipal currentUser
    ) {
        ledgerEntryService.emptyTrash(currentUser.userId());
    }

    @PostMapping("/export/csv")
    public ResponseEntity<ByteArrayResource> exportEntriesCsv(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @Valid @RequestBody LedgerCsvExportRequest request
    ) {
        LedgerEntryService.LedgerProtectedExport export = ledgerEntryService.exportEntriesCsvProtected(
                currentUser.userId(),
                request.from(),
                request.to(),
                request.secondaryPin()
        );
        String encodedFileName = URLEncoder.encode(export.fileName(), StandardCharsets.UTF_8).replace("+", "%20");
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename*=UTF-8''" + encodedFileName)
                .contentType(MediaType.parseMediaType(export.contentType()))
                .contentLength(export.content().length)
                .body(new ByteArrayResource(export.content()));
    }

    @PostMapping
    public LedgerEntryResponse createEntry(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @Valid @RequestBody LedgerEntryRequest request
    ) {
        return ledgerEntryService.create(currentUser.userId(), request);
    }

    @PostMapping("/split-payments")
    public List<LedgerEntryResponse> createSplitPayment(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @Valid @RequestBody LedgerSplitPaymentRequest request
    ) {
        return ledgerEntryService.createSplitPayment(currentUser.userId(), request);
    }

    @GetMapping("/split-payments/{groupId}")
    public LedgerEntryService.SplitPaymentGroup getSplitPayment(@AuthenticationPrincipal AppUserPrincipal currentUser, @PathVariable String groupId) {
        return ledgerEntryService.getSplitPayment(currentUser.userId(), groupId);
    }

    @PutMapping("/split-payments/{groupId}")
    public List<LedgerEntryResponse> updateSplitPayment(@AuthenticationPrincipal AppUserPrincipal currentUser, @PathVariable String groupId,
            @Valid @RequestBody LedgerSplitPaymentUpdateRequest request) {
        return ledgerEntryService.updateSplitPayment(currentUser.userId(), groupId, request);
    }

    @PatchMapping("/bulk")
    public LedgerEntryBulkUpdateResponse bulkUpdateEntries(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @Valid @RequestBody LedgerEntryBulkUpdateRequest request
    ) {
        return ledgerEntryService.bulkUpdate(currentUser.userId(), request);
    }

    @PutMapping("/{id}")
    public LedgerEntryResponse updateEntry(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long id,
            @Valid @RequestBody LedgerEntryRequest request
    ) {
        return ledgerEntryService.update(currentUser.userId(), id, request);
    }

    @PostMapping("/{id}/adjustments")
    public java.util.Map<String, Long> adjustEntry(
            @AuthenticationPrincipal AppUserPrincipal currentUser, @PathVariable Long id,
            @Valid @RequestBody LedgerAdjustmentRequest request
    ) {
        return java.util.Map.of("id", ledgerAdjustmentService.create(currentUser.userId(), id, request));
    }

    @GetMapping("/{id}/adjustments")
    public List<LedgerEntryResponse> getAdjustments(
            @AuthenticationPrincipal AppUserPrincipal currentUser, @PathVariable Long id
    ) {
        return ledgerEntryService.getAdjustmentHistory(currentUser.userId(), id);
    }

    @GetMapping("/{id}/adjustment-group")
    public LedgerAdjustmentGroupResponse getAdjustmentGroup(
            @AuthenticationPrincipal AppUserPrincipal currentUser, @PathVariable Long id
    ) {
        return ledgerEntryService.getAdjustmentGroup(currentUser.userId(), id);
    }

    @PostMapping("/{id}/adjustments/revert")
    public ResponseEntity<Void> revertAdjustment(
            @AuthenticationPrincipal AppUserPrincipal currentUser, @PathVariable Long id
    ) {
        ledgerAdjustmentService.revert(currentUser.userId(), id);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{id}")
    public void deleteEntry(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long id,
            @RequestParam(defaultValue = "false") boolean permanent
    ) {
        ledgerEntryService.delete(currentUser.userId(), id, permanent);
    }

    @PostMapping("/{id}/restore")
    public LedgerEntryResponse restoreEntry(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long id
    ) {
        return ledgerEntryService.restore(currentUser.userId(), id);
    }
}
