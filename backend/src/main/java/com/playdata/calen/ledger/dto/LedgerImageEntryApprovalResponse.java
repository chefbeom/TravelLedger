package com.playdata.calen.ledger.dto;

/**
 * Result of saving one reviewed receipt entry. When {@code alreadyApproved} is true nothing new was
 * stored and {@code entry} is null, because the same suggestion is already in the ledger.
 */
public record LedgerImageEntryApprovalResponse(
        boolean alreadyApproved,
        LedgerEntryResponse entry,
        LedgerImageAnalysisHistoryResponse history
) {
}
