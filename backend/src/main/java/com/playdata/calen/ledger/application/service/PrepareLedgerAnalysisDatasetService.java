package com.playdata.calen.ledger.application.service;

import com.playdata.calen.ledger.application.port.in.PrepareLedgerAnalysisDatasetUseCase;
import com.playdata.calen.ledger.application.port.out.LedgerAnalysisDatasetStore;
import com.playdata.calen.ledger.domain.LedgerAiComparisonPreset;
import com.playdata.calen.ledger.domain.LedgerAiAnalysisLevel;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import com.playdata.calen.ledger.domain.policy.LedgerAnalysisCalendarPolicy;
import com.playdata.calen.ledger.domain.policy.LedgerAnnualReviewPolicy;
import java.util.List;
import java.time.Instant;

/** No new encompassing transaction: existing statistics/query boundaries remain in the store adapter. */
public final class PrepareLedgerAnalysisDatasetService implements PrepareLedgerAnalysisDatasetUseCase {
    private static final int TOP_EXPENSE_LIMIT = 20;
    private final LedgerAnalysisDatasetStore store;
    public PrepareLedgerAnalysisDatasetService(LedgerAnalysisDatasetStore store) { this.store = store; }
    @Override public Dataset prepare(Long owner, AnalysisPlan plan) {
        var primary = plan.primaryRange(); var comparison = plan.comparisonRange();
        boolean summary = plan.analysisLevel() == LedgerAiAnalysisLevel.SUMMARY;
        boolean deep = plan.analysisLevel() == LedgerAiAnalysisLevel.DEEP;
        var overview = store.overview(owner, primary);
        List<CategoryBreakdown> categories = summary ? List.of() : store.categories(owner, primary);
        List<PaymentBreakdown> payments = summary ? List.of() : store.payments(owner, primary);
        List<PeriodComparison> periods = summary ? List.of() : store.periods(owner, primary.to(), LedgerAnalysisCalendarPolicy.comparisonUnitFor(plan.periodType()), LedgerAnalysisCalendarPolicy.comparisonPeriodsFor(plan.periodType()));
        var expenses = summary ? store.summaryExpenses(owner, primary) : store.expenses(owner, primary);
        var top = summary || plan.comparisonPreset() == LedgerAiComparisonPreset.WEEKLY_DIGEST ? List.<ExpenseEntryPayload>of() : store.topExpenses(owner, primary, TOP_EXPENSE_LIMIT);
        Overview comparisonOverview = null;
        List<CategoryBreakdown> comparisonCategories = List.of(); List<PaymentBreakdown> comparisonPayments = List.of(); List<ExpenseEntryPayload> comparisonExpenses = List.of();
        if (comparison != null) {
            comparisonOverview = store.overview(owner, comparison);
            if (!summary) {
                comparisonCategories = store.categories(owner, comparison);
                comparisonPayments = store.payments(owner, comparison);
            }
            comparisonExpenses = summary ? store.summaryExpenses(owner, comparison) : store.expenses(owner, comparison);
        }
        var history = deep ? store.historyDailySpend(owner,
                new DateRange(primary.from().withDayOfMonth(1).minusMonths(12), primary.from().minusDays(1))) : List.<DailySpend>of();
        var prior = deep ? store.priorReview(owner, plan.periodType(), primary.from()) : null;
        var priorYear = deep ? LedgerAnnualReviewPolicy.priorPeriod(primary, plan.periodType(), plan.selectedPrimaryRange()) : null;
        var annualPriorExpenses = priorYear == null ? null : priorYear.equals(comparison)
                ? comparisonExpenses : store.expenses(owner, priorYear);
        return new Dataset(overview, categories, payments, periods, expenses, top, comparisonOverview, comparisonCategories,
                comparisonPayments, comparisonExpenses, Instant.now(), history, prior, annualPriorExpenses);
    }
}
