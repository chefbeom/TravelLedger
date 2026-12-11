package com.playdata.calen.ledger.adapter.out.analysis;

import com.playdata.calen.ledger.ai.*;
import com.playdata.calen.ledger.adapter.in.ai.*;
import com.playdata.calen.ledger.adapter.in.ai.LedgerAnalysisPreparedData.*;
import com.playdata.calen.ledger.adapter.support.*;
import com.playdata.calen.ledger.application.port.out.LedgerAnalysisWorkFormats;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.AnalysisPlan;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DateRange;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.Dataset;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DailySpend;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.PriorReview;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.Result;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisHistoryData.AnalysisResult;
import com.playdata.calen.ledger.domain.policy.LedgerLocalReportPolicy;
import com.playdata.calen.ledger.domain.policy.LedgerDeepAnalysisPolicy;
import com.playdata.calen.ledger.domain.policy.LedgerDeepEvidencePolicy;
import com.playdata.calen.ledger.domain.policy.StandardAnalysisSnapshot;
import com.playdata.calen.ledger.domain.policy.LedgerStandardBriefPolicy;
import com.playdata.calen.ledger.domain.policy.LedgerSummaryInsightPolicy;
import com.playdata.calen.ledger.dto.*;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

/** Shared sync/async v2/API mapping. Native DTOs stay here, not in the worker core. */
@Component
@RequiredArgsConstructor
public class LedgerAnalysisFormats implements LedgerAnalysisWorkFormats {
    private static final int TOP_EXPENSE_LIMIT = 20;
    private static final int PROVIDER_EXPENSE_ENTRY_LIMIT = 200;
    private static final int PROVIDER_COMPARISON_ENTRY_LIMIT = 120;
    private static final int WEEKLY_DIGEST_PROVIDER_ENTRY_LIMIT = 20;
    private final LedgerAiAnalysisProperties properties;
    private final LedgerAiAnalysisPayloadBuilder aiPayloadBuilder;
    private final LedgerAiAnalysisJsonCodec aiJsonCodec;
    private final LedgerAiAnalysisTextSanitizer aiText;
    private final LedgerAiAnalysisReportMerger aiReportMerger;
    private final LedgerLocalReportPolicy localReports = new LedgerLocalReportPolicy();

    @Override public Prepared prepare(AnalysisPlan plan, Dataset facts) {
        var payload = buildPayload(plan, dataset(facts));
        return new Prepared() {
            @Override public String serialize() { return aiJsonCodec.write(payload); }
            @Override public LedgerAnalysisData.Request request() { return LedgerAnalysisBoundaryMapper.toRequest(payload); }
        };
    }
    @Override public AnalysisResult response(Long id, AnalysisPlan plan, Dataset facts, Result remote) {
        return LedgerAnalysisHistoryMapper.facts(buildResponse(id, plan, dataset(facts), remote));
    }
    @Override public String serializeResult(AnalysisResult result) { return aiJsonCodec.write(LedgerAnalysisHistoryMapper.response(result)); }
    @Override public String failureText(RuntimeException failure) { return aiText.redactSensitiveText(failure.getMessage(), 500); }
    public static AnalysisDataset dataset(Dataset source) {
        return new AnalysisDataset(LedgerAnalysisPreparationMapper.overview(source.overview()), LedgerAnalysisPreparationMapper.categories(source.categoryBreakdown()),
                LedgerAnalysisPreparationMapper.payments(source.paymentBreakdown()), LedgerAnalysisPreparationMapper.periods(source.periodComparison()),
                LedgerAnalysisPreparationMapper.expenses(source.expenseEntries()), LedgerAnalysisPreparationMapper.expenses(source.topExpenses()),
                LedgerAnalysisPreparationMapper.overview(source.comparisonOverview()), LedgerAnalysisPreparationMapper.categories(source.comparisonCategoryBreakdown()),
                LedgerAnalysisPreparationMapper.payments(source.comparisonPaymentBreakdown()), LedgerAnalysisPreparationMapper.expenses(source.comparisonExpenseEntries()), source.capturedAt(),
                source.historyDays(), source.priorReview(), source.annualPriorExpenses());
    }

    public LedgerAiN8nPayload buildPayload(AnalysisPlan plan, AnalysisDataset dataset) {
        if (plan.manualScope() != null) {
            var local = snapshot(plan, dataset);
            var highlights = local.highlights();
            var scrubbed = new StandardAnalysisSnapshot.Snapshot(local.metrics(), local.comparison(),
                    java.util.stream.IntStream.range(0, local.categories().size()).mapToObj(i -> {
                        var c = local.categories().get(i);
                        return new StandardAnalysisSnapshot.Category(safeLabel(c.label()), c.amount(), c.sharePercent());
                    }).toList(), local.trend(), local.evidence().stream().map(e -> new StandardAnalysisSnapshot.Evidence(
                            e.id(), (e.id().startsWith("category-") || e.id().startsWith("growth-") || e.id().startsWith("comparison-category-")
                                    || e.id().startsWith("history-category-") || e.id().startsWith("annual-driver-")
                                    || e.id().equals("annual-focus")) ? safeLabel(e.label()) : e.id(), e.amount(), e.count(), e.sharePercent())).toList(),
                    local.analysisLevel(), highlights == null ? null : new StandardAnalysisSnapshot.Highlights(highlights.busiestDay(),
                            new StandardAnalysisSnapshot.Category(safeLabel(highlights.largestExpense().label()), highlights.largestExpense().amount(), highlights.largestExpense().sharePercent())),
                    local.deepContext() == null ? null : local.deepContext().forProvider(this::safeLabel));
            return new LedgerAiN8nPayload("travelledger.ledger-ai-standard.v1", "ko", properties.getModel(),
                    plan.mode(), plan.periodType(), plan.comparisonPreset(), plan.primaryRange().from(), plan.primaryRange().to(),
                    plan.comparisonRange() == null ? null : plan.comparisonRange().from(),
                    plan.comparisonRange() == null ? null : plan.comparisonRange().to(), null, List.of(), List.of(), List.of(),
                    List.of(), List.of(), List.of(), List.of(), null, List.of(), List.of(), List.of(), aiText.redactSensitiveText(plan.focusPrompt(), 500), null,
                    "Return grounded findings with evidenceIds; do not include numeric claims.", scrubbed);
        }
        boolean weeklyDigest = plan.comparisonPreset() == LedgerAiComparisonPreset.WEEKLY_DIGEST;
        List<ExpenseEntryPayload> providerExpenseEntries = weeklyDigest
                ? aiPayloadBuilder.providerWeeklyDigestEntries(dataset.expenseEntries(), WEEKLY_DIGEST_PROVIDER_ENTRY_LIMIT)
                : aiPayloadBuilder.providerExpenseEntries(dataset.expenseEntries(), PROVIDER_EXPENSE_ENTRY_LIMIT);
        List<ExpenseEntryPayload> providerTopExpenses = weeklyDigest
                ? List.of()
                : aiPayloadBuilder.providerExpenseEntries(dataset.topExpenses(), TOP_EXPENSE_LIMIT);
        List<ExpenseEntryPayload> providerComparisonExpenseEntries = weeklyDigest
                ? aiPayloadBuilder.providerWeeklyDigestEntries(dataset.comparisonExpenseEntries(), WEEKLY_DIGEST_PROVIDER_ENTRY_LIMIT)
                : aiPayloadBuilder.providerExpenseEntries(dataset.comparisonExpenseEntries(), PROVIDER_COMPARISON_ENTRY_LIMIT);
        List<RecurringExpenseCandidatePayload> providerRecurringCandidates = weeklyDigest
                ? List.of()
                : aiPayloadBuilder.providerRecurringCandidates(buildRecurringExpenseCandidates(dataset.expenseEntries()));

        return new LedgerAiN8nPayload(
                "travelledger.ledger-ai-analysis.v2",
                "ko",
                properties.getModel(),
                plan.mode(),
                plan.periodType(),
                plan.comparisonPreset(),
                plan.primaryRange().from(),
                plan.primaryRange().to(),
                plan.comparisonRange() == null ? null : plan.comparisonRange().from(),
                plan.comparisonRange() == null ? null : plan.comparisonRange().to(),
                dataset.overview(),
                dataset.categoryBreakdown(),
                dataset.paymentBreakdown(),
                buildExpensePaymentBreakdown(dataset.expenseEntries()),
                dataset.periodComparison(),
                providerExpenseEntries,
                providerTopExpenses,
                providerRecurringCandidates,
                dataset.comparisonOverview(),
                dataset.comparisonCategoryBreakdown(),
                dataset.comparisonPaymentBreakdown(),
                providerComparisonExpenseEntries,
                plan.focusPrompt(),
                aiPayloadBuilder.buildPayloadMinimizationSummary(dataset.expenseEntries().size(), dataset.comparisonExpenseEntries().size(), providerExpenseEntries, providerComparisonExpenseEntries),
                LedgerAiOutputContract.text()
        );
    }

    public LedgerAiAnalysisResponse buildResponse(Long historyId, AnalysisPlan plan, AnalysisDataset dataset, Result remote) {
        DateRange primary = plan.primaryRange();
        DateRange comparison = plan.comparisonRange();
        var standard = plan.manualScope() == null ? null : standardReport(plan, dataset, remote);
        if (standard != null) remote = LedgerAnalysisWorkFormats.emptyStandardResult();
        LedgerAiAnalysisReportResponse report = standard == null ? buildReport(plan, dataset, remote) : LedgerAiAnalysisReportResponse.empty();
        return new LedgerAiAnalysisResponse(
                historyId,
                plan.mode(),
                plan.periodType(),
                plan.comparisonPreset(),
                primary.from(),
                primary.to(),
                comparison == null ? null : comparison.from(),
                comparison == null ? null : comparison.to(),
                properties.getModel(),
                Instant.now(),
                standard == null ? dataset.overview().expense() : standard.metrics().totalExpense(),
                standard == null ? averageDailyExpense(dataset.overview().expense(), primary) : standard.metrics().dailyAverage(),
                standard == null ? dataset.expenseEntries().size() : standard.metrics().expenseCount(),
                standard == null ? (dataset.comparisonOverview() == null ? BigDecimal.ZERO : dataset.comparisonOverview().expense()) :
                        (standard.comparison() == null ? BigDecimal.ZERO : standard.comparison().totalExpense()),
                dataset.categoryBreakdown(),
                dataset.paymentBreakdown(),
                dataset.periodComparison(),
                report,
                firstNonBlank(remote.summary(), report.keySummary()),
                firstNonEmpty(remote.highlights(), report.notableSpending()),
                firstNonEmpty(firstNonEmpty(remote.warnings(), remote.risks()), report.abnormalSpending()),
                firstNonEmpty(remote.recommendations(), report.improvementActions()),
                remote.categoryInsights(),
                firstNonEmpty(remote.paymentInsights(), singleItemList(report.topPaymentMethod())),
                firstNonEmpty(remote.trendInsights(), report.comparisonFocus()),
                firstNonEmpty(remote.unusualSpendingInsights(), report.abnormalSpending()),
                firstNonEmpty(remote.fixedCostInsights(), concatLists(report.regularSpending(), report.fixedExpenses(), report.subscriptions())),
                remote.nextPeriodForecast(),
                remote.habitAssessment(),
                standard
        );
    }

    private String safeLabel(String value) {
        return aiText.redactSensitiveText(value, 80)
                .replaceAll("[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}", "[redacted]")
                .replaceAll("(?<!\\d)(?:\\+?\\d[\\d -]{7,}\\d)(?!\\d)", "[redacted]");
    }

    private StandardAnalysisSnapshot.Snapshot snapshot(AnalysisPlan plan, AnalysisDataset d) {
        var facts = new Dataset(LedgerAnalysisPreparationMapper.overview(d.overview()),
                LedgerAnalysisPreparationMapper.categoryFacts(d.categoryBreakdown()), LedgerAnalysisPreparationMapper.paymentFacts(d.paymentBreakdown()),
                LedgerAnalysisPreparationMapper.periodFacts(d.periodComparison()), expenseFacts(d.expenseEntries()), expenseFacts(d.topExpenses()),
                LedgerAnalysisPreparationMapper.overview(d.comparisonOverview()), LedgerAnalysisPreparationMapper.categoryFacts(d.comparisonCategoryBreakdown()),
                LedgerAnalysisPreparationMapper.paymentFacts(d.comparisonPaymentBreakdown()), expenseFacts(d.comparisonExpenseEntries()),
                d.capturedAt(), d.historyDays(), d.priorReview(), d.annualPriorExpenses());
        var level = plan.manualScope().level();
        var base = StandardAnalysisSnapshot.build(facts, plan.primaryRange(), plan.comparisonRange(), level);
        if (level != LedgerAiAnalysisLevel.DEEP) return base;
        var deep = LedgerDeepAnalysisPolicy.build(facts, plan.primaryRange(), plan.periodType(), plan.manualScope().monthlyGoalKrw(),
                base.metrics(), plan.manualScope().selectedPrimaryRange());
        List<StandardAnalysisSnapshot.Evidence> evidence = new ArrayList<>(base.evidence());
        for (var window : deep.annualReview() == null ? deep.windows() : List.<LedgerDeepAnalysisPolicy.Window>of()) {
            if (window.averagePerRecordedMonth() != null) evidence.add(new StandardAnalysisSnapshot.Evidence("history-" + window.months() + "m",
                    "과거 " + window.months() + "개월 중 기록이 있는 월의 평균 (" + window.recordedMonths() + "개월)", window.averagePerRecordedMonth(), 0, null));
        }
        for (int i = 0; deep.annualReview() == null && i < deep.categoryChanges().size(); i++) {
            var category = deep.categoryChanges().get(i);
            evidence.add(new StandardAnalysisSnapshot.Evidence("history-category-" + (i + 1), "직전 3개월 분류별 증감 · " + category.label(),
                    category.change(), 0, null));
        }
        if (deep.annualReview() != null) {
            var annual = deep.annualReview();
            if (annual.year().change() != null) {
                evidence.add(new StandardAnalysisSnapshot.Evidence("annual-yoy", "전년 동기 증감 · 공통 기록 월 기준",
                        annual.year().change(), 0, annual.year().changePercent()));
            }
            for (var quarter : annual.quarters()) {
                if (quarter.comparison().change() != null) {
                    evidence.add(new StandardAnalysisSnapshot.Evidence("annual-quarter-" + quarter.number(),
                            quarter.number() + "분기 전년 동기 증감 · 공통 기록 월 기준",
                            quarter.comparison().change(), 0, quarter.comparison().changePercent()));
                }
            }
            for (int i = 0; i < annual.drivers().size(); i++) {
                var driver = annual.drivers().get(i);
                evidence.add(new StandardAnalysisSnapshot.Evidence("annual-driver-" + (i + 1), "전년 동기 변화 기여 · " + driver.label(),
                        driver.change(), driver.currentCount(), null));
            }
            if (annual.focus() != null) {
                var focus = annual.focus();
                evidence.add(new StandardAnalysisSnapshot.Evidence("annual-focus", focus.label() + " · 선택 기간 고액 상위 거래",
                        focus.topThreeAmount(), Math.min(3, focus.count()), focus.topThreeShare()));
            }
        }
        if (deep.cashFlow() != null && deep.annualReview() == null) {
            evidence.add(new StandardAnalysisSnapshot.Evidence("cash-flow", "기록된 수입에서 지출을 뺀 금액", deep.cashFlow().net(), 0, deep.cashFlow().incomeRemainingPercent()));
        }
        if (deep.weekdayBaseline() != null && deep.weekdayBaseline().averagePerRecordedDay() != null) {
            evidence.add(new StandardAnalysisSnapshot.Evidence("weekday-baseline", "같은 요일의 기록된 날 평균", deep.weekdayBaseline().averagePerRecordedDay(), 0, null));
        }
        if (deep.scenario() != null && deep.scenario().monthlyGap() != null) {
            evidence.add(new StandardAnalysisSnapshot.Evidence("goal-gap", "최근 기록 기준과 월 지출 목표의 차이 (가정)", deep.scenario().monthlyGap(), 0, null));
        }
        if (deep.previous() != null) {
            evidence.add(new StandardAnalysisSnapshot.Evidence("prior-daily", "이전 분석 시점의 일평균 지출", deep.previous().previousDailyAverage(), 0, null));
        }
        var trend = LedgerDeepAnalysisPolicy.groupTrend(base.trend(), plan.primaryRange(), deep.trendUnit());
        return new StandardAnalysisSnapshot.Snapshot(base.metrics(), base.comparison(), base.categories(), trend, List.copyOf(evidence),
                base.analysisLevel(), base.highlights(), deep);
    }

    private List<LedgerAnalysisData.ExpenseEntryPayload> expenseFacts(List<ExpenseEntryPayload> entries) {
        return entries == null ? List.of() : entries.stream().map(e -> new LedgerAnalysisData.ExpenseEntryPayload(
                e.entryDate(), e.title(), e.memo(), e.amount(), e.categoryGroupName(), e.categoryDetailName(), e.paymentMethodName())).toList();
    }

    private StandardAnalysisSnapshot.StandardReport standardReport(AnalysisPlan plan, AnalysisDataset dataset, Result remote) {
        var snapshot = snapshot(plan, dataset);
        var level = plan.manualScope().level();
        var validation = StandardAnalysisSnapshot.validate(snapshot.metrics().expenseCount() == 0 ? List.of() : remote.standardFindings(), snapshot.evidence(), level);
        var brief = level == LedgerAiAnalysisLevel.STANDARD ? LedgerStandardBriefPolicy.build(expenseFacts(dataset.expenseEntries()),
                plan.primaryRange(), plan.manualScope().selectedPrimaryRange(), plan.periodType()) : null;
        var trend = brief == null || brief.months().isEmpty() ? snapshot.trend() : brief.months().stream()
                .filter(month -> month.amount() != null).map(month -> new StandardAnalysisSnapshot.Trend(month.from(), month.amount())).toList();
        String reason = snapshot.metrics().expenseCount() == 0 ? "분석 기간에 지출 거래가 없어 통계만 제공합니다." : validation.quality().equals("STATS_ONLY") ? "근거가 확인된 AI 해석이 없어 통계만 제공합니다." :
                validation.quality().equals("AI_PARTIAL") ? "일부 해석의 근거를 확인할 수 없습니다." : null;
        var appendix = level == LedgerAiAnalysisLevel.DEEP ? LedgerDeepEvidencePolicy.build(plan.primaryRange(), expenseFacts(dataset.expenseEntries()),
                plan.comparisonRange(), expenseFacts(dataset.comparisonExpenseEntries()), dataset.annualPriorExpenses(), snapshot) : null;
        var summaryChange = level == LedgerAiAnalysisLevel.SUMMARY && snapshot.comparison() != null
                ? LedgerSummaryInsightPolicy.compare(expenseFacts(dataset.expenseEntries()),
                        expenseFacts(dataset.comparisonExpenseEntries()), snapshot) : null;
        return new StandardAnalysisSnapshot.StandardReport(1, level.name(), validation.quality(), reason,
                plan.manualScope().asOfDate(), dataset.capturedAt(), plan.manualScope().selectedPrimaryRange(), plan.primaryRange(),
                plan.comparisonRange(), snapshot.metrics(), snapshot.comparison(), snapshot.categories(), trend,
                snapshot.evidence(), validation.findings(), snapshot.highlights(), snapshot.deepContext(), brief, appendix, summaryChange);
    }

    private BigDecimal averageDailyExpense(BigDecimal expense, DateRange range) {
        return localReports.averageDailyExpense(expense, LedgerLocalReportMapper.range(range.from(), range.to()));
    }

    private List<RecurringExpenseCandidatePayload> buildRecurringExpenseCandidates(List<ExpenseEntryPayload> entries) {
        return LedgerLocalReportMapper.recurring(localReports.buildRecurringExpenseCandidates(LedgerLocalReportMapper.expenses(entries)));
    }

    private LedgerAiAnalysisReportResponse buildReport(AnalysisPlan plan, AnalysisDataset dataset, Result remote) {
        return aiReportMerger.merge(buildFallbackReport(plan, dataset), remote);
    }

    private LedgerAiAnalysisReportResponse buildFallbackReport(AnalysisPlan plan, AnalysisDataset dataset) {
        var compare = plan.comparisonRange();
        var reportPlan = LedgerLocalReportMapper.plan(plan.mode() == LedgerAiAnalysisMode.COMPARISON, plan.primaryRange().from(), plan.primaryRange().to(),
                compare == null ? null : LedgerLocalReportMapper.range(compare.from(), compare.to()));
        var reportData = LedgerLocalReportMapper.dataset(dataset.overview(), dataset.categoryBreakdown(), dataset.expenseEntries(), dataset.topExpenses(),
                dataset.comparisonOverview(), dataset.comparisonCategoryBreakdown(), dataset.comparisonExpenseEntries());
        return LedgerLocalReportMapper.response(localReports.buildFallbackReport(reportPlan, reportData));
    }

    private List<PaymentSummaryPayload> buildExpensePaymentBreakdown(List<ExpenseEntryPayload> entries) {
        return LedgerLocalReportMapper.payments(localReports.buildExpensePaymentBreakdown(LedgerLocalReportMapper.expenses(entries)));
    }

    private List<String> concatLists(List<String> first, List<String> second, List<String> third) {
        List<String> result = new ArrayList<>();
        result.addAll(firstNonEmpty(first, List.of()));
        result.addAll(firstNonEmpty(second, List.of()));
        result.addAll(firstNonEmpty(third, List.of()));
        return result;
    }

    private List<String> singleItemList(String value) {
        return aiText.hasText(value) ? List.of(value) : List.of();
    }

    private String firstNonBlank(String primary, String fallback) {
        return aiText.hasText(primary) ? primary : aiText.safeText(fallback);
    }

    private List<String> firstNonEmpty(List<String> primary, List<String> fallback) {
        return primary == null || primary.isEmpty() ? fallback : primary;
    }

    private BigDecimal nullToZero(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    public record AnalysisDataset(
            OverviewResponse overview,
            List<CategoryBreakdownItemResponse> categoryBreakdown,
            List<PaymentBreakdownItemResponse> paymentBreakdown,
            List<PeriodComparisonItemResponse> periodComparison,
            List<ExpenseEntryPayload> expenseEntries,
            List<ExpenseEntryPayload> topExpenses,
            OverviewResponse comparisonOverview,
            List<CategoryBreakdownItemResponse> comparisonCategoryBreakdown,
            List<PaymentBreakdownItemResponse> comparisonPaymentBreakdown,
            List<ExpenseEntryPayload> comparisonExpenseEntries,
            Instant capturedAt,
            List<DailySpend> historyDays,
            PriorReview priorReview,
            List<LedgerAnalysisData.ExpenseEntryPayload> annualPriorExpenses
    ) {
        public AnalysisDataset(OverviewResponse overview, List<CategoryBreakdownItemResponse> categoryBreakdown,
                List<PaymentBreakdownItemResponse> paymentBreakdown, List<PeriodComparisonItemResponse> periodComparison,
                List<ExpenseEntryPayload> expenseEntries, List<ExpenseEntryPayload> topExpenses, OverviewResponse comparisonOverview,
                List<CategoryBreakdownItemResponse> comparisonCategoryBreakdown, List<PaymentBreakdownItemResponse> comparisonPaymentBreakdown,
                List<ExpenseEntryPayload> comparisonExpenseEntries) {
            this(overview, categoryBreakdown, paymentBreakdown, periodComparison, expenseEntries, topExpenses, comparisonOverview,
                    comparisonCategoryBreakdown, comparisonPaymentBreakdown, comparisonExpenseEntries, Instant.now(), List.of(), null, null);
        }
    }
}
