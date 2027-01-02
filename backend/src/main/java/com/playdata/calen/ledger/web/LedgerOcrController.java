package com.playdata.calen.ledger.web;

import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.ledger.dto.LedgerImageAnalysisHistoryResponse;
import com.playdata.calen.ledger.dto.LedgerImageAnalysisHistoryDeleteResponse;
import com.playdata.calen.ledger.dto.LedgerEntryRequest;
import com.playdata.calen.ledger.dto.LedgerImageEntryApprovalResponse;
import com.playdata.calen.ledger.dto.LedgerImageReviewSummaryResponse;
import com.playdata.calen.ledger.dto.LedgerOcrAnalyzeResponse;
import com.playdata.calen.ledger.domain.model.LedgerImageStorageData;
import com.playdata.calen.ledger.ocr.LedgerImageEntryApprovalService;
import com.playdata.calen.ledger.ocr.LedgerOcrService;
import jakarta.validation.Valid;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping(path = {"/api/ledger/ocr", "/api/ledger/image-analysis"})
@RequiredArgsConstructor
public class LedgerOcrController {

    private final LedgerOcrService ledgerOcrService;
    private final LedgerImageEntryApprovalService entryApprovals;

    @PostMapping(value = "/analyze", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public LedgerOcrAnalyzeResponse analyzeReceipt(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestPart("file") MultipartFile file,
            @RequestParam(name = "documentType", defaultValue = "AUTO") String documentType,
            @RequestParam(name = "clientRequestId", required = false) String clientRequestId,
            @RequestParam(name = "prompt", required = false) String prompt,
            @RequestParam(name = "useExistingEntryStyle", defaultValue = "false") boolean useExistingEntryStyle,
            @RequestParam(name = "existingEntryStyleMode", required = false) String existingEntryStyleMode,
            @RequestParam(name = "existingEntryStyleReferenceDate", required = false) LocalDate existingEntryStyleReferenceDate
    ) {
        return ledgerOcrService.startAnalyze(
                currentUser.userId(), file, documentType, clientRequestId, prompt,
                useExistingEntryStyle, existingEntryStyleMode, existingEntryStyleReferenceDate
        );
    }

    @GetMapping("/history")
    public Page<LedgerImageAnalysisHistoryResponse> listHistories(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            Pageable pageable
    ) {
        return ledgerOcrService.listHistories(currentUser.userId(), pageable);
    }

    @GetMapping("/history/review-summary")
    public LedgerImageReviewSummaryResponse reviewSummary(@AuthenticationPrincipal AppUserPrincipal currentUser) {
        return ledgerOcrService.reviewSummary(currentUser.userId());
    }

    @GetMapping("/history/{historyId}")
    public LedgerImageAnalysisHistoryResponse getHistory(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long historyId
    ) {
        return ledgerOcrService.getHistory(currentUser.userId(), historyId);
    }

    @GetMapping("/history/client/{clientRequestId}")
    public LedgerImageAnalysisHistoryResponse getHistoryByClientRequestId(
            @AuthenticationPrincipal AppUserPrincipal currentUser, @PathVariable String clientRequestId) {
        return ledgerOcrService.getHistoryByClientRequestId(currentUser.userId(), clientRequestId);
    }

    @PostMapping("/history/client/{clientRequestId}/cancel")
    public LedgerImageAnalysisHistoryResponse cancelHistoryByClientRequestId(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable String clientRequestId
    ) {
        return ledgerOcrService.cancelHistoryByClientRequestId(currentUser.userId(), clientRequestId);
    }


    @DeleteMapping("/history/{historyId}")
    public LedgerImageAnalysisHistoryDeleteResponse deleteHistory(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long historyId
    ) {
        return ledgerOcrService.deleteHistory(currentUser.userId(), historyId);
    }

    @GetMapping("/history/{historyId}/image")
    public ResponseEntity<byte[]> getHistoryImage(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long historyId
    ) {
        LedgerImageStorageData.StoredImageContent image = ledgerOcrService.getHistoryImage(currentUser.userId(), historyId);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(parseMediaType(image.contentType()));
        headers.setContentDisposition(ContentDisposition.inline()
                .filename(image.fileName(), StandardCharsets.UTF_8)
                .build());
        return ResponseEntity.ok()
                .headers(headers)
                .body(image.bytes());
    }

    @PostMapping("/history/{historyId}/rerun")
    public LedgerOcrAnalyzeResponse reanalyzeHistory(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long historyId,
            @RequestPart(name = "file", required = false) MultipartFile fallbackImage,
            @RequestParam(name = "documentType", required = false) String documentType,
            @RequestParam(name = "prompt", required = false) String prompt,
            @RequestParam(name = "useExistingEntryStyle", defaultValue = "false") boolean useExistingEntryStyle,
            @RequestParam(name = "existingEntryStyleMode", required = false) String existingEntryStyleMode,
            @RequestParam(name = "existingEntryStyleReferenceDate", required = false) LocalDate existingEntryStyleReferenceDate
    ) {
        return ledgerOcrService.startReanalyzeHistoryImage(
                currentUser.userId(), historyId, documentType, prompt,
                useExistingEntryStyle, existingEntryStyleMode, existingEntryStyleReferenceDate, fallbackImage
        );
    }

    private MediaType parseMediaType(String contentType) {
        try {
            return MediaType.parseMediaType(contentType == null || contentType.isBlank() ? MediaType.APPLICATION_OCTET_STREAM_VALUE : contentType);
        } catch (RuntimeException exception) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
    }

    @PostMapping("/history/{historyId}/entries/{entryIndex}/approve")
    public LedgerImageAnalysisHistoryResponse markHistoryEntryApproved(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long historyId,
            @PathVariable int entryIndex,
            @RequestParam(name = "entryId", required = false) Long entryId
    ) {
        return ledgerOcrService.markHistoryEntryApproved(currentUser.userId(), historyId, entryIndex, entryId);
    }

    /** Saves the reviewed entry and marks it approved in one step. Repeating the call does not save it twice. */
    @PostMapping("/history/{historyId}/entries/{entryIndex}/ledger-entry")
    public LedgerImageEntryApprovalResponse approveEntry(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long historyId,
            @PathVariable int entryIndex,
            @Valid @RequestBody LedgerEntryRequest request
    ) {
        return entryApprovals.approve(currentUser.userId(), historyId, entryIndex, request);
    }

    @PostMapping("/history/{historyId}/cancel")
    public LedgerImageAnalysisHistoryResponse cancelHistory(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long historyId
    ) {
        return ledgerOcrService.cancelHistory(currentUser.userId(), historyId);
    }
}
