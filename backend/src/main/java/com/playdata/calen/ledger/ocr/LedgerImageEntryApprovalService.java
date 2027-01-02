package com.playdata.calen.ledger.ocr;

import com.playdata.calen.account.service.AppUserService;
import com.playdata.calen.ledger.dto.LedgerEntryRequest;
import com.playdata.calen.ledger.dto.LedgerEntryResponse;
import com.playdata.calen.ledger.dto.LedgerImageAnalysisHistoryResponse;
import com.playdata.calen.ledger.dto.LedgerImageEntryApprovalResponse;
import com.playdata.calen.ledger.service.LedgerEntryService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Stores a reviewed receipt entry and its approval mark together, so one suggestion is saved only once. */
@Service
@RequiredArgsConstructor
public class LedgerImageEntryApprovalService {

    private final AppUserService users;
    private final LedgerOcrService images;
    private final LedgerEntryService entries;

    @Transactional
    public LedgerImageEntryApprovalResponse approve(Long userId, Long historyId, int entryIndex, LedgerEntryRequest request) {
        // The account row lock makes repeated taps, tabs and devices wait for each other.
        users.getRequiredUserForWrite(userId);
        LedgerOcrService.EntryApproval approval = images.findEntryApproval(userId, historyId, entryIndex);
        if (approval.stored()) {
            return new LedgerImageEntryApprovalResponse(true, null, images.getHistory(userId, historyId));
        }
        LedgerEntryResponse entry = entries.create(userId, request);
        LedgerImageAnalysisHistoryResponse history = images.markHistoryEntryApproved(userId, historyId, entryIndex,
                entry.id(), approval.removedEntryId());
        // Read it again: approving has linked the entry to its receipt photo.
        return new LedgerImageEntryApprovalResponse(false, entries.getEntry(userId, entry.id()), history);
    }
}
