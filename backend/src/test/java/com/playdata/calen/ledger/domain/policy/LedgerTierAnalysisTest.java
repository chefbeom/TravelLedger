package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;

class LedgerTierAnalysisTest {
    private static final LocalDate START = LocalDate.of(2026, 12, 10);
    private static final DateRange DAY = new DateRange(START, START);

    @Test void summaryKeepsTopFiveRemainderAndThreeGroundedFindings() {
        var txs = IntStream.rangeClosed(1, 8).mapToObj(i -> new ExpenseEntryPayload(START, "private title", "memo",
                BigDecimal.valueOf(i * 100), "분류-" + i, null, null)).toList();
        var snapshot = StandardAnalysisSnapshot.build(dataset(txs, List.of(), null), DAY, null, LedgerAiAnalysisLevel.SUMMARY);
        assertThat(snapshot.metrics().totalExpense()).isEqualByComparingTo("3600");
        assertThat(snapshot.categories().stream().map(StandardAnalysisSnapshot.Category::amount)).containsExactlyElementsOf(
                List.of(800L, 700L, 600L, 500L, 400L, 600L).stream().map(BigDecimal::valueOf).toList());
        assertThat(snapshot.trend()).isEmpty();
        assertThat(snapshot.highlights().busiestDay().amount()).isEqualByComparingTo("3600");
        assertThat(snapshot.highlights().largestExpense().amount()).isEqualByComparingTo("800");
        var findings = IntStream.range(0, 5).mapToObj(i -> new StandardAnalysisSnapshot.Finding(
                "RECOMMENDATION", List.of(i == 0 ? "missing" : "largest-expense"), "지출이 집중되었습니다.", "내역을 확인하세요.", "SHORT")).toList();
        var validated = StandardAnalysisSnapshot.validate(findings, snapshot.evidence(), LedgerAiAnalysisLevel.SUMMARY);
        assertThat(validated.quality()).isEqualTo("AI_PARTIAL");
        assertThat(validated.findings()).hasSize(3).allSatisfy(f -> assertThat(f.horizon()).isNull());
    }

    @Test void deepUsesCompletedMonthsAndClassifiesGoalAsConditionalWithMinimumCoverage() {
        var sameWeekday = new DailySpend(START.minusWeeks(1), new BigDecimal("6000"), 1);
        var past = List.of(day("2026-09-01", 100000), day("2026-10-01", 200000),
                day("2026-11-01", 300000), sameWeekday, day("2026-12-10", 8888888));
        var prior = new PriorReview(42L, new DateRange(START.minusWeeks(2), START.minusWeeks(2)), BigDecimal.TEN, List.of("비공개 추천"));
        var current = new StandardAnalysisSnapshot.Metrics(BigDecimal.ONE, 1, BigDecimal.ONE);
        var actual = LedgerDeepAnalysisPolicy.build(dataset(List.of(), past, prior), DAY, LedgerAiAnalysisPeriod.DAY, 150000L, current);
        assertThat(actual.months()).hasSize(12).last().satisfies(m -> assertThat(m.month()).isEqualTo("2026-11"));
        assertThat(actual.months().get(0).amount()).isNull();
        assertThat(actual.windows().get(1).recordedMonths()).isEqualTo(3);
        assertThat(actual.scenario().baselineMonthly()).isEqualByComparingTo("200000");
        assertThat(actual.scenario().monthlyGap()).isEqualByComparingTo("50000");
        assertThat(actual.scenario().annualizedGap()).isEqualByComparingTo("600000");
        assertThat(actual.weekdayBaseline().averagePerRecordedDay()).isEqualByComparingTo("6000");
        assertThat(actual.previous().actions()).containsExactly("비공개 추천");
        assertThat(actual.forProvider(java.util.function.UnaryOperator.identity()).previous().historyId()).isNull();
        assertThat(actual.forProvider(java.util.function.UnaryOperator.identity()).previous().actions()).isNull();
        assertThat(actual.scenario().quarterlyGap()).isEqualByComparingTo("150000");
        assertThat(actual.categoryChanges()).isEmpty();
        var insufficient = LedgerDeepAnalysisPolicy.build(dataset(List.of(), past.subList(0, 1), null),
                DAY, LedgerAiAnalysisPeriod.YEAR, 150000L, current);
        assertThat(insufficient.scenario().monthlyGap()).isNull();
        assertThat(insufficient.scenario().annualizedGap()).isNull();
        assertThat(insufficient.weekdayBaseline()).isNull();
        assertThat(insufficient.previous()).isNull();
    }

    @Test void deepComparesCategoriesOnlyBetweenFullyObservedThreeMonthWindows() {
        var history = IntStream.range(0, 6).mapToObj(i -> new DailySpend(LocalDate.of(2026, 6 + i, 1),
                BigDecimal.valueOf(i < 3 ? 100 : 250), 1, "식비")).toList();
        var current = new StandardAnalysisSnapshot.Metrics(BigDecimal.ONE, 1, BigDecimal.ONE);
        var actual = LedgerDeepAnalysisPolicy.build(dataset(List.of(), history, null), DAY, LedgerAiAnalysisPeriod.MONTH, null, current);
        assertThat(actual.categoryChanges()).singleElement().satisfies(category -> {
            assertThat(category.label()).isEqualTo("식비");
            assertThat(category.recent()).isEqualByComparingTo("750");
            assertThat(category.preceding()).isEqualByComparingTo("300");
            assertThat(category.change()).isEqualByComparingTo("450");
        });
        assertThat(actual.scenario()).isNull();
        assertThat(actual.cashFlow()).isNull();
    }

    private static DailySpend day(String date, long amount) { return new DailySpend(LocalDate.parse(date), BigDecimal.valueOf(amount), 1); }
    private static Dataset dataset(List<ExpenseEntryPayload> entries, List<DailySpend> history, PriorReview previous) {
        return new Dataset(null, List.of(), List.of(), List.of(), entries, List.of(), null,
                List.of(), List.of(), List.of(), Instant.EPOCH, history, previous);
    }
}
