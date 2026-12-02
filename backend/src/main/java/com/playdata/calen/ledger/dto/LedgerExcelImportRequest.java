package com.playdata.calen.ledger.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.util.List;

public record LedgerExcelImportRequest(
        @NotEmpty(message = "At least one row is required.")
        List<@Valid LedgerExcelImportRowRequest> rows,
        @Size(max = 64) String analysisJobId
) {
    public LedgerExcelImportRequest(List<LedgerExcelImportRowRequest> rows) { this(rows, null); }
}
