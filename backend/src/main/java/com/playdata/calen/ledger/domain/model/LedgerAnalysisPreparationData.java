package com.playdata.calen.ledger.domain.model;

import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.*;
import java.time.LocalDate;
import java.time.Instant;
import java.math.BigDecimal;
import java.util.List;

/** Calendar decisions and full dataset facts, not HTTP DTOs or minimized provider payloads. */
public final class LedgerAnalysisPreparationData {
    private LedgerAnalysisPreparationData() {}
    public record Draft(LedgerAiAnalysisMode mode, LedgerAiAnalysisPeriod periodType, LedgerAiComparisonPreset comparisonPreset,
            LocalDate anchorDate, LocalDate from, LocalDate to, LocalDate compareFrom, LocalDate compareTo) {}
    public record DateRange(LocalDate from, LocalDate to) {}
    public record AnalysisPlan(LedgerAiAnalysisMode mode, LedgerAiAnalysisPeriod periodType, LedgerAiComparisonPreset comparisonPreset,
            DateRange primaryRange, DateRange comparisonRange, LedgerAiAnalysisLevel analysisLevel, DateRange selectedPrimaryRange) {
        public AnalysisPlan(LedgerAiAnalysisMode mode, LedgerAiAnalysisPeriod periodType, LedgerAiComparisonPreset comparisonPreset,
                DateRange primaryRange, DateRange comparisonRange, LedgerAiAnalysisLevel analysisLevel) {
            this(mode, periodType, comparisonPreset, primaryRange, comparisonRange, analysisLevel, primaryRange);
        }
        public AnalysisPlan(LedgerAiAnalysisMode mode, LedgerAiAnalysisPeriod periodType, LedgerAiComparisonPreset comparisonPreset,
                DateRange primaryRange, DateRange comparisonRange) {
            this(mode, periodType, comparisonPreset, primaryRange, comparisonRange, null);
        }
    }
    public record ComparisonRanges(LedgerAiAnalysisPeriod periodType, DateRange primary, DateRange comparison) {}
    public record DailySpend(LocalDate date, BigDecimal amount, long count, String category) {
        public DailySpend(LocalDate date, BigDecimal amount, long count) { this(date, amount, count, null); }
    }
    public record PriorReview(Long historyId, DateRange period, BigDecimal dailyAverage, List<String> actions) {}
    public record Dataset(Overview overview, List<CategoryBreakdown> categoryBreakdown, List<PaymentBreakdown> paymentBreakdown,
            List<PeriodComparison> periodComparison, List<ExpenseEntryPayload> expenseEntries, List<ExpenseEntryPayload> topExpenses,
            Overview comparisonOverview, List<CategoryBreakdown> comparisonCategoryBreakdown,
            List<PaymentBreakdown> comparisonPaymentBreakdown, List<ExpenseEntryPayload> comparisonExpenseEntries, Instant capturedAt,
            List<DailySpend> historyDays, PriorReview priorReview, List<ExpenseEntryPayload> annualPriorExpenses) {
        public Dataset(Overview overview, List<CategoryBreakdown> categoryBreakdown, List<PaymentBreakdown> paymentBreakdown,
                List<PeriodComparison> periodComparison, List<ExpenseEntryPayload> expenseEntries, List<ExpenseEntryPayload> topExpenses,
                Overview comparisonOverview, List<CategoryBreakdown> comparisonCategoryBreakdown,
                List<PaymentBreakdown> comparisonPaymentBreakdown, List<ExpenseEntryPayload> comparisonExpenseEntries, Instant capturedAt,
                List<DailySpend> historyDays, PriorReview priorReview) {
            this(overview, categoryBreakdown, paymentBreakdown, periodComparison, expenseEntries, topExpenses, comparisonOverview,
                    comparisonCategoryBreakdown, comparisonPaymentBreakdown, comparisonExpenseEntries, capturedAt, historyDays, priorReview, null);
        }
        public Dataset(Overview overview, List<CategoryBreakdown> categoryBreakdown, List<PaymentBreakdown> paymentBreakdown,
                List<PeriodComparison> periodComparison, List<ExpenseEntryPayload> expenseEntries, List<ExpenseEntryPayload> topExpenses,
                Overview comparisonOverview, List<CategoryBreakdown> comparisonCategoryBreakdown,
                List<PaymentBreakdown> comparisonPaymentBreakdown, List<ExpenseEntryPayload> comparisonExpenseEntries) {
            this(overview, categoryBreakdown, paymentBreakdown, periodComparison, expenseEntries, topExpenses, comparisonOverview,
                    comparisonCategoryBreakdown, comparisonPaymentBreakdown, comparisonExpenseEntries, Instant.now(), List.of(), null);
        }
    }
}
