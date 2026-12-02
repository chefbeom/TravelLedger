package com.playdata.calen.ledger.dto;

import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.SheetCoverage;
import java.util.List;

public record LedgerExcelPreviewResponse(
        String fileName,
        String sheetName,
        Integer headerRowNumber,
        int detectedRowCount,
        int readyRowCount,
        int skippedRowCount,
        List<String> notes,
        List<LedgerExcelPreviewRowResponse> rows,
        List<SheetCoverage> sheetCoverage,
        String sourceFingerprint
) {
    public LedgerExcelPreviewResponse(String fileName, String sheetName, Integer headerRowNumber, int detectedRowCount,
            int readyRowCount, int skippedRowCount, List<String> notes, List<LedgerExcelPreviewRowResponse> rows) {
        this(fileName, sheetName, headerRowNumber, detectedRowCount, readyRowCount, skippedRowCount, notes, rows, List.of(), null);
    }

    public LedgerExcelPreviewResponse(String fileName, String sheetName, Integer headerRowNumber, int detectedRowCount,
            int readyRowCount, int skippedRowCount, List<String> notes, List<LedgerExcelPreviewRowResponse> rows, List<SheetCoverage> sheetCoverage) {
        this(fileName, sheetName, headerRowNumber, detectedRowCount, readyRowCount, skippedRowCount, notes, rows, sheetCoverage, null);
    }

    public LedgerExcelPreviewResponse withSourceFingerprint(String fingerprint) {
        return new LedgerExcelPreviewResponse(fileName, sheetName, headerRowNumber, detectedRowCount, readyRowCount,
                skippedRowCount, notes, rows, sheetCoverage, fingerprint);
    }
}
