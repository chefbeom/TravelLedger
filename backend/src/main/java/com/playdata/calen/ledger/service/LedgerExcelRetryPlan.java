package com.playdata.calen.ledger.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.SheetCoverage;
import com.playdata.calen.ledger.dto.LedgerExcelPreviewResponse;
import com.playdata.calen.ledger.dto.LedgerExcelPreviewRowResponse;
import com.playdata.calen.ledger.dto.LedgerExcelRetryCorrection;
import java.util.*;
import java.util.stream.Collectors;

/** A retry uses the identical workbook, retains previous results, and only replaces previously missing rows. */
final class LedgerExcelRetryPlan {
    private LedgerExcelRetryPlan() {}

    static String attach(ObjectMapper mapper, String input, LedgerExcelPreviewResponse previous) throws JsonProcessingException {
        return attach(mapper, input, previous, null);
    }

    static String attach(ObjectMapper mapper, String input, LedgerExcelPreviewResponse previous, LedgerExcelRetryCorrection correction) throws JsonProcessingException {
        var root = (ObjectNode) mapper.readTree(input);
        var payload = (ObjectNode) root.path("payload");
        if (previous.sourceFingerprint() == null || !previous.sourceFingerprint().equals(payload.path("sourceFingerprint").asText())) {
            throw new BadRequestException("다시 분석하려면 처음 업로드한 것과 같은 원본 파일을 선택해 주세요.");
        }
        var missingBySheet = previous.sheetCoverage().stream().filter(sheet -> !sheet.unprocessedRowNumbers().isEmpty())
                .collect(Collectors.toMap(SheetCoverage::sheetName, SheetCoverage::unprocessedRowNumbers));
        var selected = payload.putObject("retryRows");
        if (correction != null && payload.path("sheets").size() != 1) throw new BadRequestException("시트 한 개의 원본 행만 직접 확인할 수 있습니다.");
        for (var sheet : payload.path("sheets")) {
            String name = sheet.path("sheetName").asText();
            var missing = missingBySheet.get(name);
            if (missing == null) throw new BadRequestException("미처리 행이 있는 시트만 다시 분석할 수 있습니다.");
            if (correction != null) {
                var excluded = correction.excludedRows() == null ? Set.<Integer>of() : new HashSet<>(correction.excludedRows());
                var table = correction.table();
                if (!missing.containsAll(excluded) || (table == null && excluded.isEmpty()) || (table != null &&
                        (table.direction() == null || table.firstDataRow() <= 0 || table.lastDataRow() < table.firstDataRow()))) {
                    throw new BadRequestException("미처리 원본 행 번호와 열 지정을 확인해 주세요.");
                }
                var relevant = missing.stream().filter(row -> excluded.contains(row)
                        || (table != null && row >= table.firstDataRow() && row <= table.lastDataRow())).toList();
                if (relevant.isEmpty()) throw new BadRequestException("지정 범위에 미처리 원본 행이 없습니다.");
                missing = relevant;
                payload.set("manualCorrection", mapper.valueToTree(correction));
            }
            var rows = selected.putArray(name);
            missing.forEach(rows::add);
        }
        if (selected.isEmpty()) throw new BadRequestException("미처리 시트를 선택해 주세요.");
        payload.set("retryBase", mapper.valueToTree(previous));
        return mapper.writeValueAsString(root);
    }

    static LedgerExcelPreviewResponse finish(ObjectMapper mapper, String input, LedgerExcelPreviewResponse result) throws JsonProcessingException {
        if (input == null || !input.stripLeading().startsWith("{")) return result;
        var payload = mapper.readTree(input).path("payload");
        var fingerprint = payload.path("sourceFingerprint").asText(null);
        if (!payload.path("retryBase").isObject()) return fingerprint == null ? result : result.withSourceFingerprint(fingerprint);
        var previous = mapper.treeToValue(payload.path("retryBase"), LedgerExcelPreviewResponse.class);
        return merge(previous, result);
    }

    static LedgerExcelPreviewResponse merge(LedgerExcelPreviewResponse previous, LedgerExcelPreviewResponse retry) {
        var target = previous.sheetCoverage().stream().collect(Collectors.toMap(SheetCoverage::sheetName,
                sheet -> Set.copyOf(sheet.unprocessedRowNumbers())));
        var rows = new ArrayList<>(previous.rows());
        var newCandidates = new HashMap<String, Set<Integer>>();
        record RowKey(String sheet, Integer row, Integer amountColumn) {}
        var seen = new HashSet<RowKey>();
        for (var row : rows) seen.add(new RowKey(row.sourceSheetName(), row.sourceRowNumber(), row.sourceAmountColumn()));
        for (var row : retry.rows()) {
            if (row.sourceRowNumber() != null && target.getOrDefault(row.sourceSheetName(), Set.of()).contains(row.sourceRowNumber())
                    && seen.add(new RowKey(row.sourceSheetName(), row.sourceRowNumber(), row.sourceAmountColumn()))) {
                newCandidates.computeIfAbsent(row.sourceSheetName(), key -> new HashSet<>()).add(row.sourceRowNumber());
                rows.add(row);
            }
        }
        var newExclusions = retry.sheetCoverage().stream().collect(Collectors.toMap(SheetCoverage::sheetName, SheetCoverage::excludedRowNumbers));
        var coverage = new ArrayList<SheetCoverage>();
        var order = new HashMap<String, Integer>();
        for (var base : previous.sheetCoverage()) {
            order.put(base.sheetName(), coverage.size());
            var candidates = newCandidates.getOrDefault(base.sheetName(), Set.of());
            var addedExclusions = new HashSet<>(newExclusions.getOrDefault(base.sheetName(), List.of()));
            addedExclusions.retainAll(target.get(base.sheetName()));
            addedExclusions.removeAll(candidates);
            var exclusions = new TreeSet<>(base.excludedRowNumbers());
            exclusions.addAll(addedExclusions);
            var stillMissing = base.unprocessedRowNumbers().stream().filter(row -> !candidates.contains(row) && !addedExclusions.contains(row)).toList();
            coverage.add(new SheetCoverage(base.sheetName(), base.inputRowCount(), base.candidateRowCount() + candidates.size(),
                    List.copyOf(exclusions), stillMissing));
        }
        rows.sort(Comparator.comparingInt((LedgerExcelPreviewRowResponse row) -> order.getOrDefault(row.sourceSheetName(), Integer.MAX_VALUE))
                .thenComparing(row -> row.sourceRowNumber() == null ? 0 : row.sourceRowNumber())
                .thenComparing(row -> row.sourceAmountColumn() == null ? 0 : row.sourceAmountColumn()));
        var indexed = new ArrayList<LedgerExcelPreviewRowResponse>();
        for (var row : rows) indexed.add(new LedgerExcelPreviewRowResponse(indexed.size() + 1, row.sourceSheetName(), row.sourceRowNumber(),
                row.entryDate(), row.entryTime(), row.title(), row.memo(), row.amount(), row.entryType(), row.paymentMethodName(),
                row.categoryGroupName(), row.categoryDetailName(), row.ready(), row.issues(), row.sourceAmountColumn()));
        int ready = (int) indexed.stream().filter(LedgerExcelPreviewRowResponse::ready).count();
        var notes = new ArrayList<>(new LinkedHashSet<>(retry.notes()));
        notes.add("기존 분석 결과를 유지하고 미처리 범위만 새로 확인했습니다.");
        return new LedgerExcelPreviewResponse(previous.fileName(), previous.sheetName(), null, indexed.size(), ready, indexed.size() - ready,
                List.copyOf(notes), List.copyOf(indexed), List.copyOf(coverage), previous.sourceFingerprint());
    }
}
