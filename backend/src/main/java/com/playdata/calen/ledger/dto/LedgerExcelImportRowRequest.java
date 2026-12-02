package com.playdata.calen.ledger.dto;

import com.playdata.calen.ledger.domain.EntryType;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;

public record LedgerExcelImportRowRequest(
        boolean selected,
        String sourceSheetName,
        @NotNull(message = "Entry date is required.")
        LocalDate entryDate,
        LocalTime entryTime,
        @NotBlank(message = "Title is required.")
        String title,
        String memo,
        @NotNull(message = "Amount is required.")
        @DecimalMin(value = "0.01", message = "Amount must be greater than zero.")
        @Digits(integer = 13, fraction = 2, message = "엑셀 거래 금액은 정수 13자리, 소수 2자리 범위여야 합니다.")
        BigDecimal amount,
        @NotNull(message = "Entry type is required.")
        EntryType entryType,
        String paymentMethodName,
        String categoryGroupName,
        String categoryDetailName,
        Integer sourceRowNumber,
        Boolean reviewConfirmed,
        @Min(1) @Max(64) Integer sourceAmountColumn
) {
    public LedgerExcelImportRowRequest(boolean selected, String sourceSheetName, LocalDate entryDate, LocalTime entryTime,
            String title, String memo, BigDecimal amount, EntryType entryType, String paymentMethodName, String categoryGroupName,
            String categoryDetailName, Integer sourceRowNumber) {
        this(selected, sourceSheetName, entryDate, entryTime, title, memo, amount, entryType, paymentMethodName,
                categoryGroupName, categoryDetailName, sourceRowNumber, null, null);
    }

    public LedgerExcelImportRowRequest(boolean selected, String sourceSheetName, LocalDate entryDate, LocalTime entryTime,
            String title, String memo, BigDecimal amount, EntryType entryType, String paymentMethodName, String categoryGroupName,
            String categoryDetailName, Integer sourceRowNumber, Boolean reviewConfirmed) {
        this(selected, sourceSheetName, entryDate, entryTime, title, memo, amount, entryType, paymentMethodName,
                categoryGroupName, categoryDetailName, sourceRowNumber, reviewConfirmed, null);
    }
}
