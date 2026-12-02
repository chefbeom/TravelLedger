package com.playdata.calen.ledger.service;

import com.playdata.calen.ledger.adapter.out.jobs.LedgerAiRecoverySources;
import com.playdata.calen.ledger.application.port.in.RecoverLedgerAiJobsUseCase;
import com.playdata.calen.ledger.application.port.out.LedgerAiRecoveryPort.WorkbookCursor;
import com.playdata.calen.ledger.application.service.RecoverLedgerAiJobsService;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.common.exception.*;
import com.playdata.calen.common.jobs.WorkLeaseService;
import com.playdata.calen.ledger.domain.LedgerExcelAnalysisJob;
import com.playdata.calen.ledger.dto.LedgerExcelPreviewResponse;
import com.playdata.calen.ledger.dto.LedgerExcelImportRowRequest;
import com.playdata.calen.ledger.dto.LedgerExcelPreviewRowResponse;
import com.playdata.calen.ledger.dto.LedgerExcelRetryCorrection;
import com.playdata.calen.ledger.repository.LedgerExcelAnalysisJobRepository;
import com.playdata.calen.ledger.application.port.in.FinalizeLedgerAiJobUseCase;
import com.playdata.calen.ledger.domain.model.LedgerAiJobData.*;
import com.playdata.calen.ledger.domain.policy.LedgerAiJobLifecyclePolicy;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.FutureTask;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.task.TaskExecutor;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
public class LedgerAiExcelJobService {
    private final LedgerAiExcelImportService importer;
    private final LedgerExcelAnalysisJobRepository jobs;
    private final LedgerAiExcelJobWriter jobWriter;
    private final WorkLeaseService leases;
    private final ObjectMapper mapper;
    private final TaskExecutor executor;
    private final FinalizeLedgerAiJobUseCase finalizer;
    private final ConcurrentHashMap<String, FutureTask<Void>> tasks = new ConcurrentHashMap<>();
    private final RecoverLedgerAiJobsUseCase jobRecovery = new RecoverLedgerAiJobsService();
    private volatile WorkbookCursor recoveryCursor = new WorkbookCursor(null, "");

    public LedgerAiExcelJobService(LedgerAiExcelImportService importer, LedgerExcelAnalysisJobRepository jobs, LedgerAiExcelJobWriter jobWriter,
            WorkLeaseService leases, ObjectMapper mapper, @Qualifier("ledgerAiTaskExecutor") TaskExecutor executor, FinalizeLedgerAiJobUseCase finalizer) {
        this.importer = importer; this.jobs = jobs; this.jobWriter = jobWriter; this.leases = leases; this.mapper = mapper; this.executor = executor;
        this.finalizer = finalizer;
    }

    @org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public JobResponse start(Long userId, MultipartFile file) {
        return start(userId, file, null);
    }

    @org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public JobResponse start(Long userId, MultipartFile file, java.util.List<Integer> selectedSheets) {
        return start(userId, file, selectedSheets, null);
    }

    @org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public JobResponse start(Long userId, MultipartFile file, java.util.List<Integer> selectedSheets, String retryOf) {
        return start(userId, file, selectedSheets, retryOf, null);
    }

    @org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public JobResponse start(Long userId, MultipartFile file, java.util.List<Integer> selectedSheets, String retryOf, LedgerExcelRetryCorrection correction) {
        if (correction != null && retryOf == null) throw new BadRequestException("직접 열 지정은 미처리 결과에서 시작해 주세요.");
        if (retryOf != null && (retryOf.isBlank() || retryOf.length() > 64 || selectedSheets == null || selectedSheets.isEmpty()))
            throw new BadRequestException("다시 분석할 시트를 선택해 주세요.");
        try (var admission = leases.tryAcquire("excel-admission:" + userId, Duration.ofMinutes(2))) {
            if (admission == null || jobs.countByOwnerIdAndStatus(userId, "PROCESSING") >= 5)
                throw new TooManyRequestsException("진행 중인 Excel 분석이 많습니다. 잠시 후 다시 시도해 주세요.", 30);
            var prior = retryOf == null ? null : get(userId, retryOf);
            if (prior != null) {
                if (!"COMPLETED".equals(prior.status()) || prior.result() == null || prior.result().sheetCoverage() == null)
                    throw new BadRequestException("다시 분석할 결과가 없습니다.");
            }
            // Preparing and reading the workbook doesn't depend on an AI provider.
            // The analyzer asks the provider only for layouts it cannot read locally.
            String input = selectedSheets == null ? importer.prepareInput(userId, file) : importer.prepareInput(userId, file, selectedSheets);
            if (prior != null) {
                try { input = LedgerExcelRetryPlan.attach(mapper, input, prior.result(), correction); }
                catch (com.fasterxml.jackson.core.JsonProcessingException failure) { throw new BadRequestException("다시 분석할 원본과 결과를 확인할 수 없습니다."); }
            }
            LedgerExcelAnalysisJob job = jobWriter.create(userId, input);
            submit(job, false);
            return response(job);
        }
    }

    public JobResponse get(Long userId, String id) {
        return response(jobs.findByIdAndOwnerId(id, userId).orElseThrow(() -> new NotFoundException("Excel 분석 작업을 찾을 수 없습니다.")));
    }

    public void requireCompletePreviewForCommit(Long userId, String id) {
        requireCompletePreviewForCommit(userId, id, null);
    }

    public String requireCompletePreviewForCommit(Long userId, String id, java.util.List<LedgerExcelImportRowRequest> rows) {
        var job = get(userId, id);
        var preview = job.result();
        if (!"COMPLETED".equals(job.status()) || preview == null) {
            throw new BadRequestException("완료된 Excel 분석 결과에서만 거래를 등록할 수 있습니다.");
        }
        // Older completed jobs did not store coverage. Preserve their existing import behavior.
        if (preview.sheetCoverage() != null && preview.sheetCoverage().stream().anyMatch(sheet -> !sheet.unprocessedRowNumbers().isEmpty())) {
            throw new BadRequestException("미처리 행이 남은 Excel 분석에서는 거래를 등록할 수 없습니다.");
        }
        if (rows == null || preview.sourceFingerprint() == null) return null;
        record RowKey(String sheet, Integer rowNumber, Integer amountColumn) {}
        var available = new java.util.HashMap<RowKey, LedgerExcelPreviewRowResponse>();
        for (var row : preview.rows()) available.put(new RowKey(row.sourceSheetName(), row.sourceRowNumber(), row.sourceAmountColumn()), row);
        for (var row : rows) {
            if (!row.selected()) continue;
            var source = available.remove(new RowKey(row.sourceSheetName(), row.sourceRowNumber(), row.sourceAmountColumn()));
            if (source == null) throw new BadRequestException("미리보기에 없는 행이나 중복 선택한 원본 행은 등록할 수 없습니다.");
            if (!source.ready() && !Boolean.TRUE.equals(row.reviewConfirmed())) {
                throw new BadRequestException("확인 경고가 있던 행은 원본 대조를 확인해 주세요.");
            }
        }
        return preview.sourceFingerprint();
    }

    private void submit(LedgerExcelAnalysisJob job, boolean recovering) {
        var lease = leases.tryAcquire("excel-job:" + job.getId(), Duration.ofMinutes(2));
        if (lease == null) return;
        String id = job.getId();
        FutureTask<Void> task = new FutureTask<>(() -> process(id, lease), null) {
            @Override protected void done() { tasks.remove(id, this); lease.close(); }
        };
        if (tasks.putIfAbsent(id, task) != null) { task.cancel(false); return; }
        try { executor.execute(task); }
        catch (RuntimeException failure) {
            task.cancel(false);
            if (!recovering) fail(job);
            throw new TooManyRequestsException("Excel 분석 대기열이 가득 찼습니다. 잠시 후 다시 시도해 주세요.", 30);
        }
    }

    private void process(String id, WorkLeaseService.Lease lease) {
        LedgerExcelAnalysisJob job = jobs.findById(id).orElse(null);
        if (job == null || !LedgerAiJobLifecyclePolicy.isProcessing(job.getStatus()) || !lease.isValid()) return;
        try {
            LedgerExcelPreviewResponse result = importer.analyzePreparedInput(job.getInputJson(), () -> lease.isValid()
                    && jobs.existsByIdAndOwnerIdAndStatusAndVersion(id, job.getOwnerId(), "PROCESSING", job.getVersion()));
            if (!lease.isValid()) return;
            result = LedgerExcelRetryPlan.finish(mapper, job.getInputJson(), result);
            finalizer.complete(new Completion(ref(job), null, mapper.writeValueAsString(result), null, LocalDateTime.now()));
        } catch (Exception failure) { if (lease.isValid()) fail(job); }
    }

    private void fail(LedgerExcelAnalysisJob job) {
        finalizer.fail(new Failure(ref(job), "Excel AI 분석에 실패했습니다. 설정을 확인하거나 다시 시도해 주세요.", null, LocalDateTime.now()));
    }

    private ExcelJob ref(LedgerExcelAnalysisJob job) { return new ExcelJob(job.getOwnerId(), job.getId(), job.getVersion()); }

    @Scheduled(fixedDelay = 60000, initialDelay = 60000)
    void recover() {
        jobRecovery.recoverWorkbooks(LedgerAiRecoverySources.workbooks(jobs,
                () -> recoveryCursor, cursor -> recoveryCursor = cursor,
                tasks::containsKey, job -> submit(job, true)));
    }

    private JobResponse response(LedgerExcelAnalysisJob job) {
        LedgerExcelPreviewResponse result = null;
        if (job.getResultJson() != null) {
            try { result = mapper.readValue(job.getResultJson(), LedgerExcelPreviewResponse.class); }
            catch (Exception failure) { throw new ServiceUnavailableException("Excel 분석 결과를 읽을 수 없습니다."); }
        }
        return new JobResponse(job.getId(), job.getStatus(), result, job.getErrorMessage());
    }

    public record JobResponse(String jobId, String status, LedgerExcelPreviewResponse result, String errorMessage) { }
}
