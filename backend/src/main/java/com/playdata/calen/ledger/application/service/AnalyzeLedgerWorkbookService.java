package com.playdata.calen.ledger.application.service;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.TooManyRequestsException;
import com.playdata.calen.ledger.application.port.in.AnalyzeLedgerWorkbookUseCase;
import com.playdata.calen.ledger.application.port.out.*;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.*;
import com.playdata.calen.ledger.domain.policy.LedgerWorkbookPreviewPolicy;
import com.playdata.calen.ledger.domain.policy.LedgerWorkbookLayoutPolicy;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.concurrent.CancellationException;
import java.util.function.BooleanSupplier;

public final class AnalyzeLedgerWorkbookService implements AnalyzeLedgerWorkbookUseCase {
    private final PreparedLedgerWorkbookPort inputs;
    private final LedgerWorkbookExtractionPort extraction;
    public AnalyzeLedgerWorkbookService(PreparedLedgerWorkbookPort inputs, LedgerWorkbookExtractionPort extraction) {
        this.inputs = inputs; this.extraction = extraction;
    }
    @Override public Preview analyze(String preparedInput, BooleanSupplier canContinue) {
        var workbook = inputs.read(preparedInput);
        if (!workbook.layoutWindows().isEmpty()) return analyzeLayout(workbook, canContinue);
        if (workbook.batches().isEmpty()) {
            requireActive(canContinue);
            var result = extraction.extract(workbook.payloadJson());
            requireActive(canContinue);
            return LedgerWorkbookPreviewPolicy.preview(workbook, result);
        }
        requireActive(canContinue);
        var provider = extraction.forWorkbook();
        var candidates = new ArrayList<Candidate>();
        var exclusions = new ArrayList<ExcludedRow>();
        var notes = new ArrayList<String>();
        int invalidReferences = 0;
        int conflictingReferences = 0;
        for (var batch : workbook.batches()) {
            requireActive(canContinue);
            Extraction result;
            try {
                result = provider.extract(batch.payloadJson());
            } catch (BadRequestException | TooManyRequestsException failure) {
                if (candidates.isEmpty() && exclusions.isEmpty()) throw failure;
                // Preserve completed batches, but do not mark the rest as processed or keep billing a failing provider.
                notes.add("AI 분석이 중간에 멈췄습니다. 미처리 행을 확인한 뒤 파일을 나눠 다시 분석해 주세요.");
                break;
            }
            var classified = new HashMap<String, Integer>();
            for (var row : result.rows()) classified.merge(row.sourceId(), 1, Integer::sum);
            for (var row : result.excludedRows()) classified.merge(row.sourceId(), 1, Integer::sum);
            for (var id : batch.sourceIds()) if (classified.getOrDefault(id, 0) > 1) conflictingReferences++;
            for (var row : result.rows()) {
                if (row.sourceId() != null && batch.sourceIds().contains(row.sourceId())) {
                    if (classified.get(row.sourceId()) == 1) candidates.add(row);
                }
                else invalidReferences++;
            }
            for (var row : result.excludedRows()) {
                if (row.sourceId() != null && batch.sourceIds().contains(row.sourceId())) {
                    if (classified.get(row.sourceId()) == 1) exclusions.add(row);
                }
                else invalidReferences++;
            }
        }
        requireActive(canContinue);
        if (invalidReferences > 0) notes.add("현재 분석 구간의 원본 Excel 행과 연결되지 않은 결과 " + invalidReferences + "건은 무시했습니다.");
        if (conflictingReferences > 0) notes.add("AI가 여러 번 분류한 원본 Excel 행 " + conflictingReferences + "개는 미처리로 표시했습니다.");
        return LedgerWorkbookPreviewPolicy.preview(workbook, new Extraction(candidates, notes, exclusions));
    }

    private Preview analyzeLayout(Workbook workbook, BooleanSupplier canContinue) {
        requireActive(canContinue);
        var provider = workbook.layoutWindows().stream().allMatch(window -> window.manual()) ? null : extraction.forWorkbook();
        var candidates = new ArrayList<Candidate>();
        var exclusions = new ArrayList<ExcludedRow>();
        var notes = new java.util.LinkedHashSet<String>();
        int failures = 0;
        for (var window : workbook.layoutWindows()) {
            requireActive(canContinue);
            Extraction values;
            try {
                if (window.manual()) {
                    values = LedgerWorkbookLayoutPolicy.read(window, window.manualTable() == null ? java.util.List.of() : java.util.List.of(window.manualTable()));
                    if (!window.manualExclusions().isEmpty()) {
                        var reviewed = window.rows().stream().filter(row -> window.manualExclusions().contains(row.rowNumber()))
                                .map(row -> row.reference().sourceId()).collect(java.util.stream.Collectors.toSet());
                        for (var id : reviewed) if (workbook.sourcesById().containsKey(id)) exclusions.add(new ExcludedRow(id, "NON_TRANSACTION"));
                        values = new Extraction(values.rows().stream().filter(row -> !reviewed.contains(row.sourceId())).toList(), values.notes(), values.excludedRows());
                    }
                } else {
                    var proposal = provider.extract(window.providerPayload());
                    values = LedgerWorkbookLayoutPolicy.read(window, proposal.layouts());
                }
            } catch (BadRequestException | TooManyRequestsException failure) {
                notes.add("AI가 일부 표 구조를 읽지 못했습니다. 미처리 행과 해당 시트를 확인해 주세요.");
                values = LedgerWorkbookLayoutPolicy.read(window, java.util.List.of());
                failures++;
            }
            for (var row : values.rows()) if (workbook.sourcesById().containsKey(row.sourceId())) candidates.add(row);
            for (var row : values.excludedRows()) if (workbook.sourcesById().containsKey(row.sourceId())) exclusions.add(row);
            notes.addAll(values.notes());
            // Avoid charging repeated requests when the provider or its configuration is failing.
            if (failures >= 2) break;
        }
        requireActive(canContinue);
        return LedgerWorkbookPreviewPolicy.preview(workbook, new Extraction(candidates, new ArrayList<>(notes), exclusions));
    }

    private static void requireActive(BooleanSupplier canContinue) {
        if (Thread.currentThread().isInterrupted() || !canContinue.getAsBoolean()) {
            throw new CancellationException("Excel analysis is no longer active.");
        }
    }
}
