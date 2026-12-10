package com.playdata.calen.ledger.application.port.out;

import com.playdata.calen.ledger.domain.ComparisonUnit;
import com.playdata.calen.ledger.domain.LedgerAiAnalysisPeriod;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DateRange;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DailySpend;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.PriorReview;
import java.time.LocalDate;
import java.util.List;

public interface LedgerAnalysisDatasetStore {
    Overview overview(Long owner, DateRange range);
    List<CategoryBreakdown> categories(Long owner, DateRange range);
    List<PaymentBreakdown> payments(Long owner, DateRange range);
    List<PeriodComparison> periods(Long owner, LocalDate anchor, ComparisonUnit unit, int count);
    List<ExpenseEntryPayload> expenses(Long owner, DateRange range);
    default List<ExpenseEntryPayload> summaryExpenses(Long owner, DateRange range) { return expenses(owner, range); }
    List<ExpenseEntryPayload> topExpenses(Long owner, DateRange range, int limit);
    default List<DailySpend> historyDailySpend(Long owner, DateRange range) { return List.of(); }
    default PriorReview priorReview(Long owner, LedgerAiAnalysisPeriod period, LocalDate before) { return null; }
}
