package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.LedgerAiAnalysisPeriod;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Comparator;
import java.util.Map;
import java.util.TreeMap;

/** Extends the selected period with bounded, earlier observations. No imputation or causal inference. */
public final class LedgerDeepAnalysisPolicy {
    private LedgerDeepAnalysisPolicy() {}

    public record Month(String month, BigDecimal amount, long expenseCount) {}
    public record Window(int months, int recordedMonths, BigDecimal averagePerRecordedMonth) {}
    public record WeekdayBaseline(int checkedDays, int recordedDays, BigDecimal averagePerRecordedDay) {}
    public enum TrendUnit { DAY, WEEK, MONTH }
    public record Scenario(long monthlyGoalKrw, BigDecimal baselineMonthly, BigDecimal monthlyGap, BigDecimal annualizedGap,
            BigDecimal quarterlyGap) {}
    public record CategoryChange(String label, BigDecimal recent, BigDecimal preceding, BigDecimal change) {}
    public record CashFlow(BigDecimal income, BigDecimal net, BigDecimal incomeRemainingPercent) {}
    public record Previous(DateRange period, BigDecimal previousDailyAverage, BigDecimal currentDailyAverage,
            Long historyId, List<String> actions) {}
    public record Context(List<Month> months, List<Window> windows, TrendUnit trendUnit, WeekdayBaseline weekdayBaseline,
            Scenario scenario, Previous previous, List<CategoryChange> categoryChanges, CashFlow cashFlow,
            LedgerAnnualReviewPolicy.Review annualReview) {
        public Context forProvider(java.util.function.UnaryOperator<String> labelFilter) {
            return new Context(annualReview == null ? months : List.of(), annualReview == null ? windows : List.of(), trendUnit, weekdayBaseline, scenario, previous == null ? null :
                    new Previous(previous.period(), previous.previousDailyAverage(), previous.currentDailyAverage(), null, null),
                    annualReview == null ? categoryChanges.stream().map(c -> new CategoryChange(labelFilter.apply(c.label()), c.recent(), c.preceding(), c.change())).toList() : List.of(),
                    annualReview == null ? cashFlow : null, annualReview == null ? null : annualReview.forProvider(labelFilter));
        }
    }

    public static Context build(Dataset data, DateRange period, LedgerAiAnalysisPeriod type, Long goal,
            StandardAnalysisSnapshot.Metrics current) {
        return build(data, period, type, goal, current, period);
    }

    public static Context build(Dataset data, DateRange period, LedgerAiAnalysisPeriod type, Long goal,
            StandardAnalysisSnapshot.Metrics current, DateRange selectedPeriod) {
        YearMonth boundary = YearMonth.from(period.from());
        Map<LocalDate, DailySpend> daily = new TreeMap<>();
        if (data.historyDays() != null) {
            for (DailySpend day : data.historyDays()) {
                if (day.date() != null && !day.date().isBefore(boundary.minusMonths(12).atDay(1))
                        && day.date().isBefore(period.from()) && day.count() > 0 && day.amount() != null) {
                    daily.merge(day.date(), day, (a, b) -> new DailySpend(a.date(), a.amount().add(b.amount()), a.count() + b.count()));
                }
            }
        }
        Map<YearMonth, Month> monthly = new TreeMap<>();
        daily.forEach((date, total) -> {
            var month = YearMonth.from(date);
            if (month.isBefore(boundary)) monthly.merge(month, new Month(month.toString(), total.amount(), total.count()),
                    (a, b) -> new Month(a.month(), a.amount().add(b.amount()), a.expenseCount() + b.expenseCount()));
        });
        var months = java.util.stream.LongStream.rangeClosed(1, 12).mapToObj(i -> boundary.minusMonths(13 - i))
                .map(month -> monthly.getOrDefault(month, new Month(month.toString(), null, 0))).toList();
        var windows = List.of(window(months, 3), window(months, 6), window(months, 12));
        var categoryChanges = windows.get(1).recordedMonths() == 6
                ? categoryChanges(data.historyDays(), boundary) : List.<CategoryChange>of();
        WeekdayBaseline weekday = null;
        if (type == LedgerAiAnalysisPeriod.DAY) {
            var sameDay = java.util.stream.LongStream.rangeClosed(1, 8).mapToObj(period.from()::minusWeeks)
                    .filter(daily::containsKey).map(daily::get).toList();
            weekday = new WeekdayBaseline(8, sameDay.size(),
                    average(sameDay.stream().map(DailySpend::amount).reduce(BigDecimal.ZERO, BigDecimal::add), sameDay.size()));
        }
        Scenario scenario = null;
        if (goal != null) {
            BigDecimal baseline = windows.get(0).recordedMonths() == 3 ? windows.get(0).averagePerRecordedMonth() : null;
            BigDecimal gap = baseline == null || baseline.signum() <= 0 ? null : baseline.subtract(BigDecimal.valueOf(goal)).max(BigDecimal.ZERO);
            scenario = new Scenario(goal, baseline, gap, times(gap, 12), times(gap, 3));
        }
        var prior = data.priorReview();
        Previous previous = prior == null || current.expenseCount() == 0 ? null :
                new Previous(prior.period(), prior.dailyAverage(), current.dailyAverage(), prior.historyId(), prior.actions());
        long days = ChronoUnit.DAYS.between(period.from(), period.to()) + 1;
        TrendUnit trendUnit = days <= 35 ? TrendUnit.DAY : days <= 100 ? TrendUnit.WEEK : TrendUnit.MONTH;
        BigDecimal income = data.overview() == null ? null : data.overview().income();
        CashFlow cashFlow = null;
        if (income != null && income.signum() > 0) {
            BigDecimal net = income.subtract(current.totalExpense());
            cashFlow = new CashFlow(income, net, net.movePointRight(2).divide(income, 2, RoundingMode.HALF_UP));
        }
        return new Context(months, windows, trendUnit, weekday, scenario, previous, categoryChanges, cashFlow,
                LedgerAnnualReviewPolicy.build(data, period, type, selectedPeriod));
    }

    private static List<CategoryChange> categoryChanges(List<DailySpend> history, YearMonth boundary) {
        var recent = new TreeMap<String, BigDecimal>();
        var earlier = new TreeMap<String, BigDecimal>();
        LocalDate from = boundary.minusMonths(6).atDay(1), split = boundary.minusMonths(3).atDay(1), end = boundary.atDay(1);
        for (var row : history) {
            if (row.date() == null || row.amount() == null || row.count() <= 0 || row.date().isBefore(from) || !row.date().isBefore(end)) continue;
            String category = row.category() == null || row.category().isBlank() ? "미분류" : row.category();
            (row.date().isBefore(split) ? earlier : recent).merge(category, row.amount(), BigDecimal::add);
        }
        var names = new java.util.TreeSet<>(recent.keySet());
        names.addAll(earlier.keySet());
        return names.stream().map(name -> {
            var current = recent.getOrDefault(name, BigDecimal.ZERO);
            var before = earlier.getOrDefault(name, BigDecimal.ZERO);
            return new CategoryChange(name, current, before, current.subtract(before));
        }).filter(c -> c.change().signum() != 0)
                .sorted(Comparator.<CategoryChange, BigDecimal>comparing(c -> c.change().abs()).reversed().thenComparing(CategoryChange::label))
                .limit(5).toList();
    }

    public static List<StandardAnalysisSnapshot.Trend> groupTrend(List<StandardAnalysisSnapshot.Trend> trend,
            DateRange period, TrendUnit unit) {
        if (unit == TrendUnit.DAY) return trend;
        var buckets = new TreeMap<LocalDate, BigDecimal>();
        for (var point : trend) {
            LocalDate start = unit == TrendUnit.WEEK
                    ? period.from().plusWeeks(ChronoUnit.DAYS.between(period.from(), point.date()) / 7)
                    : point.date().withDayOfMonth(1);
            buckets.merge(start.isBefore(period.from()) ? period.from() : start, point.amount(), BigDecimal::add);
        }
        return buckets.entrySet().stream().map(bucket -> new StandardAnalysisSnapshot.Trend(bucket.getKey(), bucket.getValue())).toList();
    }

    private static Window window(List<Month> values, int length) {
        var recorded = values.subList(values.size() - length, values.size()).stream().filter(month -> month.amount() != null).toList();
        return new Window(length, recorded.size(),
                average(recorded.stream().map(Month::amount).reduce(BigDecimal.ZERO, BigDecimal::add), recorded.size()));
    }

    private static BigDecimal average(BigDecimal total, int count) {
        return count == 0 ? null : total.divide(BigDecimal.valueOf(count), 2, RoundingMode.HALF_UP);
    }
    private static BigDecimal times(BigDecimal amount, int factor) {
        return amount == null ? null : amount.multiply(BigDecimal.valueOf(factor));
    }
}
