package com.playdata.calen.ledger.adapter.in.ai;

import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.dto.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** Existing v2 stored-input shape. Kept separate from the orchestrator and the pure outbound request. */
public final class LedgerAnalysisPreparedData {
    private LedgerAnalysisPreparedData() {}

    public record LedgerAiN8nPayload(
            String schemaVersion,
            String language,
            String model,
            LedgerAiAnalysisMode mode,
            LedgerAiAnalysisPeriod periodType,
            LedgerAiComparisonPreset comparisonPreset,
            LocalDate from,
            LocalDate to,
            LocalDate compareFrom,
            LocalDate compareTo,
            OverviewResponse overview,
            List<CategoryBreakdownItemResponse> categoryBreakdown,
            List<PaymentBreakdownItemResponse> paymentBreakdown,
            List<PaymentSummaryPayload> expensePaymentBreakdown,
            List<PeriodComparisonItemResponse> periodComparison,
            List<ExpenseEntryPayload> expenseEntries,
            List<ExpenseEntryPayload> topExpenses,
            List<RecurringExpenseCandidatePayload> recurringExpenseCandidates,
            OverviewResponse comparisonOverview,
            List<CategoryBreakdownItemResponse> comparisonCategoryBreakdown,
            List<PaymentBreakdownItemResponse> comparisonPaymentBreakdown,
            List<ExpenseEntryPayload> comparisonExpenseEntries,
            String focusPrompt,
            PayloadMinimizationSummary payloadMinimization,
            String outputContract,
            @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
            com.playdata.calen.ledger.domain.policy.StandardAnalysisSnapshot.Snapshot standardSnapshot
    ) {
        public LedgerAiN8nPayload(String schemaVersion, String language, String model, LedgerAiAnalysisMode mode,
            LedgerAiAnalysisPeriod periodType, LedgerAiComparisonPreset comparisonPreset, LocalDate from, LocalDate to,
            LocalDate compareFrom, LocalDate compareTo, OverviewResponse overview, List<CategoryBreakdownItemResponse> categoryBreakdown,
            List<PaymentBreakdownItemResponse> paymentBreakdown, List<PaymentSummaryPayload> expensePaymentBreakdown,
            List<PeriodComparisonItemResponse> periodComparison, List<ExpenseEntryPayload> expenseEntries, List<ExpenseEntryPayload> topExpenses,
            List<RecurringExpenseCandidatePayload> recurringExpenseCandidates, OverviewResponse comparisonOverview,
            List<CategoryBreakdownItemResponse> comparisonCategoryBreakdown, List<PaymentBreakdownItemResponse> comparisonPaymentBreakdown,
            List<ExpenseEntryPayload> comparisonExpenseEntries, String focusPrompt, PayloadMinimizationSummary payloadMinimization, String outputContract) {
            this(schemaVersion, language, model, mode, periodType, comparisonPreset, from, to, compareFrom, compareTo, overview,
                categoryBreakdown, paymentBreakdown, expensePaymentBreakdown, periodComparison, expenseEntries, topExpenses,
                recurringExpenseCandidates, comparisonOverview, comparisonCategoryBreakdown, comparisonPaymentBreakdown,
                comparisonExpenseEntries, focusPrompt, payloadMinimization, outputContract, null);
        }
    }

    public record PayloadMinimizationSummary(
            int expenseEntryTotalCount,
            int expenseEntrySentCount,
            int expenseEntryOverflowCount,
            int comparisonExpenseEntryTotalCount,
            int comparisonExpenseEntrySentCount,
            int comparisonExpenseEntryOverflowCount,
            int textLimit,
            int memoLimit
    ) {
    }

    public record ExpenseEntryPayload(
            LocalDate entryDate,
            String title,
            String memo,
            BigDecimal amount,
            String categoryGroupName,
            String categoryDetailName,
            String paymentMethodName
    ) {
    }

    public record PaymentSummaryPayload(
            String paymentMethodName,
            BigDecimal totalAmount,
            long entryCount
    ) {
    }

    public record RecurringExpenseCandidatePayload(
            String title,
            String categoryGroupName,
            String categoryDetailName,
            String paymentMethodName,
            int occurrenceCount,
            BigDecimal totalAmount,
            BigDecimal averageAmount,
            LocalDate firstDate,
            LocalDate lastDate,
            List<LocalDate> dates
    ) {
    }
}
