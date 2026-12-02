package com.playdata.calen.ledger.web;

import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.ledger.dto.LedgerExcelImportRequest;
import com.playdata.calen.ledger.dto.LedgerExcelImportResultResponse;
import com.playdata.calen.ledger.dto.LedgerExcelPreviewResponse;
import com.playdata.calen.ledger.dto.LedgerExcelRetryCorrection;
import com.playdata.calen.ledger.service.LedgerAiExcelImportService;
import com.playdata.calen.ledger.service.LedgerExcelImportService;
import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/entries/imports/excel")
@RequiredArgsConstructor
public class LedgerExcelImportController {

    private final LedgerExcelImportService ledgerExcelImportService;
    private final LedgerAiExcelImportService ledgerAiExcelImportService;

    @org.springframework.beans.factory.annotation.Autowired
    private com.playdata.calen.ledger.service.LedgerAiExcelJobService excelJobs;

    @PostMapping("/preview-ai/jobs")
    public org.springframework.http.ResponseEntity<com.playdata.calen.ledger.service.LedgerAiExcelJobService.JobResponse> startAiPreview(
            @AuthenticationPrincipal AppUserPrincipal currentUser, @RequestParam("file") MultipartFile file,
            @RequestParam(value = "sheets", required = false) List<Integer> selectedSheets,
            @RequestParam(value = "retryOf", required = false) String retryOf,
            @Valid @RequestPart(value = "correction", required = false) LedgerExcelRetryCorrection correction) {
        return org.springframework.http.ResponseEntity.accepted().body(excelJobs.start(currentUser.userId(), file, selectedSheets, retryOf, correction));
    }

    @PostMapping("/preview-ai/inspect")
    public LedgerAiExcelImportService.WorkbookInspection inspectWorkbook(
            @AuthenticationPrincipal AppUserPrincipal currentUser, @RequestParam("file") MultipartFile file) {
        return ledgerAiExcelImportService.inspect(currentUser.userId(), file);
    }

    @org.springframework.web.bind.annotation.GetMapping("/preview-ai/jobs/{jobId}")
    public com.playdata.calen.ledger.service.LedgerAiExcelJobService.JobResponse aiPreviewStatus(
            @AuthenticationPrincipal AppUserPrincipal currentUser, @org.springframework.web.bind.annotation.PathVariable String jobId) {
        return excelJobs.get(currentUser.userId(), jobId);
    }

    @PostMapping("/preview")
    public LedgerExcelPreviewResponse preview(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam("file") MultipartFile file
    ) {
        return ledgerExcelImportService.preview(currentUser.userId(), file);
    }


    @PostMapping("/preview-ai")
    public LedgerExcelPreviewResponse previewWithAi(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam("file") MultipartFile file
    ) {
        return ledgerAiExcelImportService.preview(currentUser.userId(), file);
    }

    @PostMapping("/commit")
    public LedgerExcelImportResultResponse commit(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @Valid @RequestBody LedgerExcelImportRequest request
    ) {
        if (request.analysisJobId() == null) return ledgerExcelImportService.importRows(currentUser.userId(), request);
        String sourceFingerprint = excelJobs.requireCompletePreviewForCommit(currentUser.userId(), request.analysisJobId(), request.rows());
        return ledgerExcelImportService.importRows(currentUser.userId(), request, sourceFingerprint);
    }
}
