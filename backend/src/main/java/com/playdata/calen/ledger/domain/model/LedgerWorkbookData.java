package com.playdata.calen.ledger.domain.model;

import com.playdata.calen.ledger.domain.EntryType;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class LedgerWorkbookData {
    private LedgerWorkbookData() {}
    public record SourceReference(String sourceId, String sheetName, int rowNumber) {}
    public record Choices(Set<String> paymentMethods, Map<String, Set<String>> categoryDetailsByGroup) {}
    public record ExtractionBatch(String payloadJson, Set<String> sourceIds) {}
    /** payloadJson is the existing serialized workbook request, not a provider response envelope. */
    public record Workbook(String fileName, String sheetName, Choices choices, Map<String, SourceReference> sourcesById,
            Map<String, SourceReference> sourcesByLocation, String payloadJson, List<ExtractionBatch> batches,
            List<String> visibleSheetNames, int hiddenSheets, List<LedgerWorkbookLayout.Window> layoutWindows) {
        public Workbook(String fileName, String sheetName, Choices choices, Map<String, SourceReference> sourcesById,
                Map<String, SourceReference> sourcesByLocation, String payloadJson) {
            this(fileName, sheetName, choices, sourcesById, sourcesByLocation, payloadJson, List.of(), List.of(), 0, List.of());
        }
        public Workbook(String fileName, String sheetName, Choices choices, Map<String, SourceReference> sourcesById,
                Map<String, SourceReference> sourcesByLocation, String payloadJson, List<ExtractionBatch> batches,
                List<String> visibleSheetNames, int hiddenSheets) {
            this(fileName, sheetName, choices, sourcesById, sourcesByLocation, payloadJson, batches, visibleSheetNames, hiddenSheets, List.of());
        }
    }
    // Preserve the legacy distinction: negative JSON numbers remain negative; text amounts use abs().
    public record Amount(BigDecimal number, String text) {}
    public record Candidate(String sourceId, String sourceSheetName, int sourceRowNumber, String entryDate, String entryTime,
            String title, String memo, Amount amount, String entryType, String paymentMethodName, String categoryGroupName,
            String categoryDetailName, List<String> issues, Integer sourceAmountColumn, boolean knownMonthlyLayout) {
        public Candidate(String sourceId, String sourceSheetName, int sourceRowNumber, String entryDate, String entryTime,
                String title, String memo, Amount amount, String entryType, String paymentMethodName, String categoryGroupName,
                String categoryDetailName, List<String> issues) {
            this(sourceId, sourceSheetName, sourceRowNumber, entryDate, entryTime, title, memo, amount, entryType, paymentMethodName,
                    categoryGroupName, categoryDetailName, issues, null, false);
        }
    }
    public record ExcludedRow(String sourceId, String reason) {}
    public record Extraction(List<Candidate> rows, List<String> notes, List<ExcludedRow> excludedRows, List<LedgerWorkbookLayout.Table> layouts) {
        public Extraction(List<Candidate> rows, List<String> notes, List<ExcludedRow> excludedRows) { this(rows, notes, excludedRows, List.of()); }
        public Extraction(List<Candidate> rows, List<String> notes) { this(rows, notes, List.of()); }
    }
    public record SheetCoverage(String sheetName, int inputRowCount, int candidateRowCount,
            List<Integer> excludedRowNumbers, List<Integer> unprocessedRowNumbers) {}
    public record PreviewRow(int previewIndex, String sourceSheetName, Integer sourceRowNumber, LocalDate entryDate,
            LocalTime entryTime, String title, String memo, BigDecimal amount, EntryType entryType, String paymentMethodName,
            String categoryGroupName, String categoryDetailName, boolean ready, List<String> issues, Integer sourceAmountColumn) {
        public PreviewRow(int previewIndex, String sourceSheetName, Integer sourceRowNumber, LocalDate entryDate,
                LocalTime entryTime, String title, String memo, BigDecimal amount, EntryType entryType, String paymentMethodName,
                String categoryGroupName, String categoryDetailName, boolean ready, List<String> issues) {
            this(previewIndex, sourceSheetName, sourceRowNumber, entryDate, entryTime, title, memo, amount, entryType, paymentMethodName,
                    categoryGroupName, categoryDetailName, ready, issues, null);
        }
    }
    public record Preview(String fileName, String sheetName, int detectedRowCount, int readyRowCount, int skippedRowCount,
            List<String> notes, List<PreviewRow> rows, List<SheetCoverage> sheetCoverage) {
        public Preview(String fileName, String sheetName, int detectedRowCount, int readyRowCount, int skippedRowCount,
                List<String> notes, List<PreviewRow> rows) {
            this(fileName, sheetName, detectedRowCount, readyRowCount, skippedRowCount, notes, rows, List.of());
        }
    }
}
