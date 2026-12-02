package com.playdata.calen.ledger.dto;

import com.playdata.calen.ledger.domain.EntryType;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;

public record LedgerExcelPreviewRowResponse(
        int previewIndex,
        String sourceSheetName,
        Integer sourceRowNumber,
        LocalDate entryDate,
        LocalTime entryTime,
        String title,
        String memo,
        BigDecimal amount,
        EntryType entryType,
        String paymentMethodName,
        String categoryGroupName,
        String categoryDetailName,
        boolean ready,
        List<String> issues,
        Integer sourceAmountColumn
) {
    public LedgerExcelPreviewRowResponse(int previewIndex, String sourceSheetName, Integer sourceRowNumber, LocalDate entryDate,
            LocalTime entryTime, String title, String memo, BigDecimal amount, EntryType entryType, String paymentMethodName,
            String categoryGroupName, String categoryDetailName, boolean ready, List<String> issues) {
        this(previewIndex, sourceSheetName, sourceRowNumber, entryDate, entryTime, title, memo, amount, entryType, paymentMethodName,
                categoryGroupName, categoryDetailName, ready, issues, null);
    }
}
