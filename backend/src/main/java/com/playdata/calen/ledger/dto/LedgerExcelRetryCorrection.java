package com.playdata.calen.ledger.dto;

import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Table;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;

/** Explicit user correction for unresolved rows in one original sheet. */
public record LedgerExcelRetryCorrection(Table table, @Size(max = 2000) List<@NotNull @Min(1) Integer> excludedRows) {}
