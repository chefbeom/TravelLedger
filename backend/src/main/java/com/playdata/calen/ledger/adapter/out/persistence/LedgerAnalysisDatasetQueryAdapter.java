package com.playdata.calen.ledger.adapter.out.persistence;

import com.playdata.calen.ledger.ai.LedgerAiAnalysisJsonCodec;
import com.playdata.calen.ledger.adapter.support.LedgerAnalysisPreparationMapper;
import com.playdata.calen.ledger.application.port.out.LedgerAnalysisDatasetStore;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import com.playdata.calen.ledger.repository.LedgerAiAnalysisHistoryRepository;
import com.playdata.calen.ledger.repository.LedgerEntryRepository;
import com.playdata.calen.ledger.service.StatisticsService;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Component;

/** No new transaction: retain StatisticsService and the original repository query boundaries. */
@Component
public class LedgerAnalysisDatasetQueryAdapter implements LedgerAnalysisDatasetStore {
    private final StatisticsService statistics;
    private final LedgerEntryRepository entries;
    private final LedgerAiAnalysisHistoryRepository histories;
    private final LedgerAiAnalysisJsonCodec codec;

    @Autowired
    public LedgerAnalysisDatasetQueryAdapter(StatisticsService statistics, LedgerEntryRepository entries,
            LedgerAiAnalysisHistoryRepository histories, LedgerAiAnalysisJsonCodec codec) {
        this.statistics = statistics;
        this.entries = entries;
        this.histories = histories;
        this.codec = codec;
    }

    public LedgerAnalysisDatasetQueryAdapter(StatisticsService statistics, LedgerEntryRepository entries) {
        this(statistics, entries, null, null);
    }
    @Override public Overview overview(Long owner, DateRange range) { return LedgerAnalysisPreparationMapper.overview(statistics.getOverview(owner, range.from(), range.to())); }
    @Override public List<CategoryBreakdown> categories(Long owner, DateRange range) { return LedgerAnalysisPreparationMapper.categoryFacts(statistics.getCategoryBreakdown(owner, range.from(), range.to(), EntryType.EXPENSE)); }
    @Override public List<PaymentBreakdown> payments(Long owner, DateRange range) { return LedgerAnalysisPreparationMapper.paymentFacts(statistics.getPaymentBreakdown(owner, range.from(), range.to())); }
    @Override public List<PeriodComparison> periods(Long owner, LocalDate anchor, ComparisonUnit unit, int count) { return LedgerAnalysisPreparationMapper.periodFacts(statistics.compare(owner, anchor, unit, count)); }
    @Override public List<ExpenseEntryPayload> expenses(Long owner, DateRange range) { return entries.findExpenseEntriesForAiAnalysis(owner, range.from(), range.to(), EntryType.EXPENSE).stream().map(this::expense).toList(); }
    @Override public List<ExpenseEntryPayload> summaryExpenses(Long owner, DateRange range) {
        return entries.findSummaryExpensesForAiAnalysis(owner, range.from(), range.to(), EntryType.EXPENSE).stream()
                .map(row -> new ExpenseEntryPayload(row.getEntryDate(), null, null, number(row.getAmount()),
                        row.getCategoryGroupName(), null, null)).toList();
    }
    @Override public List<ExpenseEntryPayload> topExpenses(Long owner, DateRange range, int limit) { return entries.findTopExpenseEntriesForAiAnalysis(owner, range.from(), range.to(), EntryType.EXPENSE, PageRequest.of(0, limit)).stream().map(this::expense).toList(); }
    @Override public List<DailySpend> historyDailySpend(Long owner, DateRange range) {
        return entries.findDailySpendForAiAnalysis(owner, range.from(), range.to(), EntryType.EXPENSE).stream()
                .map(day -> new DailySpend(day.getEntryDate(), number(day.getAmount()), day.getExpenseCount(), day.getCategoryGroupName())).toList();
    }

    @Override public PriorReview priorReview(Long owner, LedgerAiAnalysisPeriod period, LocalDate before) {
        for (var history : histories.findTop5ByOwnerIdAndStatusAndPeriodTypeAndToDateLessThanAndExecutionMatchKeyIsNotNullOrderByToDateDescCreatedAtDescIdDesc(
                owner, LedgerAiAnalysisStatus.COMPLETED, period, before)) {
            if (!hasText(history.getResultJson())) continue;
            try {
                var response = codec.readResult(history.getResultJson());
                var report = response == null ? null : response.standardReport();
                if (report == null || report.metrics() == null || report.metrics().expenseCount() == 0
                        || report.metrics().dailyAverage() == null || report.findings() == null) continue;
                var actions = report.findings().stream().filter(java.util.Objects::nonNull)
                        .map(finding -> finding.nextAction()).filter(this::hasText).distinct().limit(3).toList();
                if (!actions.isEmpty()) return new PriorReview(history.getId(), new DateRange(history.getFromDate(), history.getToDate()),
                        report.metrics().dailyAverage(), actions);
            } catch (IllegalStateException invalidResult) {
                // Old or unreadable report: try an earlier record without blocking the current analysis.
            }
        }
        return null;
    }
    private ExpenseEntryPayload expense(LedgerEntryRepository.AiExpenseEntryAggregate r) {
        return new ExpenseEntryPayload(r.getEntryDate(), text(r.getTitle()), text(r.getMemo()), number(r.getAmount()),
                text(r.getCategoryGroupName()), hasText(r.getCategoryDetailName()) ? r.getCategoryDetailName() : "Uncategorized", text(r.getPaymentMethodName()));
    }
    private String text(String value) { return value == null ? "" : value; }
    private BigDecimal number(BigDecimal value) { return value == null ? BigDecimal.ZERO : value; }
    private boolean hasText(String value) { return value != null && !value.isBlank(); }
}
