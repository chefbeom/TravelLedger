package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.LedgerAiAnalysisPeriod;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.*;
import java.util.function.UnaryOperator;

/** Compare like calendar dates and only months with recorded expenses on both sides. */
public final class LedgerAnnualReviewPolicy {
    private static final BigDecimal ZERO = BigDecimal.ZERO;
    private LedgerAnnualReviewPolicy() {}

    public record Month(int number, BigDecimal current, BigDecimal previous, boolean partial) {}
    public record Comparison(int months, int comparableMonths, BigDecimal current, BigDecimal previous,
            BigDecimal change, BigDecimal changePercent) {}
    public record Quarter(int number, Comparison comparison, boolean partial) {}
    public record Driver(String label, BigDecimal change, long currentCount, long previousCount,
            BigDecimal currentAverage, BigDecimal previousAverage, BigDecimal frequencyEffect, BigDecimal sizeEffect) {}
    public record Detail(String label, BigDecimal amount, long count) {}
    public record Focus(String label, BigDecimal amount, long count, BigDecimal topThreeAmount,
            BigDecimal topThreeShare, List<Detail> details) {}
    public record Review(DateRange currentPeriod, DateRange previousPeriod, Comparison year,
            List<Quarter> quarters, List<Month> months, List<Driver> drivers, BigDecimal otherChange, Focus focus) {
        public Review forProvider(UnaryOperator<String> label) {
            var safeDrivers = drivers.stream().map(d -> new Driver(label.apply(d.label()), d.change(), d.currentCount(),
                    d.previousCount(), d.currentAverage(), d.previousAverage(), d.frequencyEffect(), d.sizeEffect())).toList();
            var safeFocus = focus == null ? null : new Focus(label.apply(focus.label()), focus.amount(), focus.count(),
                    focus.topThreeAmount(), focus.topThreeShare(),
                    focus.details().stream().map(d -> new Detail(label.apply(d.label()), d.amount(), d.count())).toList());
            return new Review(currentPeriod, previousPeriod, year, quarters, months, safeDrivers, otherChange, safeFocus);
        }
    }

    public static Review build(Dataset data, DateRange period, LedgerAiAnalysisPeriod type) {
        return build(data, period, type, period);
    }

    public static DateRange priorPeriod(DateRange period, LedgerAiAnalysisPeriod type, DateRange selectedPeriod) {
        boolean wholeYearSelected = selectedPeriod != null && selectedPeriod.from().getDayOfYear() == 1
                && selectedPeriod.to().equals(selectedPeriod.from().plusYears(1).minusDays(1));
        if (!(type == LedgerAiAnalysisPeriod.YEAR || (type == LedgerAiAnalysisPeriod.CUSTOM && wholeYearSelected))
                || period.from().getDayOfYear() != 1 || period.from().getYear() != period.to().getYear()) return null;
        return new DateRange(period.from().minusYears(1), period.to().minusYears(1));
    }

    public static Review build(Dataset data, DateRange period, LedgerAiAnalysisPeriod type, DateRange selectedPeriod) {
        var previousPeriod = priorPeriod(period, type, selectedPeriod);
        if (previousPeriod == null) return null;
        var entries = data.expenseEntries() == null ? List.<ExpenseEntryPayload>of() : data.expenseEntries().stream()
                .filter(e -> in(e.entryDate(), period) && e.amount() != null).toList();
        // Use the very rows captured in the appendix whenever exact previous-year rows are available.
        var priorFacts = data.annualPriorExpenses() == null ? data.historyDays() : data.annualPriorExpenses().stream()
                .map(e -> new DailySpend(e.entryDate(), e.amount(), 1, e.categoryGroupName())).toList();
        var history = priorFacts == null ? List.<DailySpend>of() : priorFacts.stream()
                .filter(e -> in(e.date(), previousPeriod) && e.amount() != null && e.count() > 0).toList();
        Map<Integer, BigDecimal> current = new HashMap<>(), previous = new HashMap<>();
        entries.forEach(e -> current.merge(e.entryDate().getMonthValue(), e.amount(), BigDecimal::add));
        history.forEach(e -> previous.merge(e.date().getMonthValue(), e.amount(), BigDecimal::add));
        var months = new ArrayList<Month>();
        int end = period.to().getMonthValue();
        for (int m = 1; m <= end; m++) {
            months.add(new Month(m, current.get(m), previous.get(m),
                    m == end && period.to().getDayOfMonth() < YearMonth.from(period.to()).lengthOfMonth()));
        }
        var quarters = new ArrayList<Quarter>();
        for (int q = 1; q <= (end + 2) / 3; q++) {
            var rows = months.subList((q - 1) * 3, Math.min(q * 3, months.size()));
            quarters.add(new Quarter(q, compare(rows), rows.size() < 3 || rows.stream().anyMatch(Month::partial)));
        }
        var matched = new HashSet<Integer>();
        months.stream().filter(LedgerAnnualReviewPolicy::matched).forEach(m -> matched.add(m.number()));
        Map<String, Totals> now = new TreeMap<>(), before = new TreeMap<>();
        entries.stream().filter(e -> matched.contains(e.entryDate().getMonthValue()))
                .forEach(e -> add(now, name(e.categoryGroupName()), e.amount(), 1));
        history.stream().filter(e -> matched.contains(e.date().getMonthValue()))
                .forEach(e -> add(before, name(e.category()), e.amount(), e.count()));
        var union = new TreeSet<>(now.keySet());
        union.addAll(before.keySet());
        var drivers = union.stream().map(label -> driver(label, now.getOrDefault(label, Totals.EMPTY), before.getOrDefault(label, Totals.EMPTY)))
                .filter(d -> d.change().signum() != 0)
                .sorted(Comparator.<Driver, BigDecimal>comparing(d -> d.change().abs()).reversed().thenComparing(Driver::label))
                .limit(4).toList();
        var year = compare(months);
        BigDecimal otherChange = year.change() == null ? null :
                year.change().subtract(drivers.stream().map(Driver::change).reduce(ZERO, BigDecimal::add));
        var focusCategory = drivers.isEmpty() ? null : drivers.get(0).label();
        var focus = focus(entries, focusCategory);
        return new Review(period, previousPeriod, year, List.copyOf(quarters), List.copyOf(months), drivers, otherChange, focus);
    }

    private static Focus focus(List<ExpenseEntryPayload> entries, String preferred) {
        Map<String, Totals> groups = new TreeMap<>();
        entries.forEach(e -> add(groups, name(e.categoryGroupName()), e.amount(), 1));
        if (groups.isEmpty()) return null;
        String group = preferred != null && groups.containsKey(preferred) ? preferred :
                groups.entrySet().stream().max(Comparator.comparing(e -> e.getValue().amount())).orElseThrow().getKey();
        var selected = entries.stream().filter(e -> group.equals(name(e.categoryGroupName()))).toList();
        Map<String, Totals> details = new TreeMap<>();
        selected.forEach(e -> add(details, name(e.categoryDetailName()), e.amount(), 1));
        var children = details.entrySet().stream().sorted(Map.Entry.<String, Totals>comparingByValue(Comparator.comparing(Totals::amount)).reversed())
                .limit(3).map(e -> new Detail(e.getKey(), e.getValue().amount(), e.getValue().count())).toList();
        var top = selected.stream().map(ExpenseEntryPayload::amount).sorted(Comparator.reverseOrder()).limit(3).reduce(ZERO, BigDecimal::add);
        var totals = groups.get(group);
        return new Focus(group, totals.amount(), totals.count(), top, percent(top, totals.amount()), children);
    }

    private static Driver driver(String label, Totals current, Totals previous) {
        var delta = current.amount().subtract(previous.amount());
        var currAvg = current.average();
        var prevAvg = previous.average();
        // Count difference valued at the prior average, with the rounding residual assigned to size.
        var frequency = prevAvg == null || currAvg == null ? null :
                previous.amount().multiply(BigDecimal.valueOf(current.count() - previous.count()))
                        .divide(BigDecimal.valueOf(previous.count()), 2, RoundingMode.HALF_UP);
        return new Driver(label, delta, current.count(), previous.count(), currAvg, prevAvg,
                frequency, frequency == null ? null : delta.subtract(frequency));
    }

    private static Comparison compare(List<Month> months) {
        var matched = months.stream().filter(LedgerAnnualReviewPolicy::matched).toList();
        if (matched.isEmpty()) return new Comparison(months.size(), 0, null, null, null, null);
        var current = matched.stream().map(Month::current).reduce(ZERO, BigDecimal::add);
        var previous = matched.stream().map(Month::previous).reduce(ZERO, BigDecimal::add);
        var change = current.subtract(previous);
        return new Comparison(months.size(), matched.size(), current, previous, change, percent(change, previous));
    }

    private static boolean matched(Month m) { return m.current() != null && m.previous() != null; }
    private static boolean in(LocalDate date, DateRange period) { return date != null && !date.isBefore(period.from()) && !date.isAfter(period.to()); }
    private static String name(String value) { return value == null || value.isBlank() || "Uncategorized".equals(value) ? "미분류" : value; }
    private static BigDecimal percent(BigDecimal value, BigDecimal base) {
        return base.signum() > 0 ? value.movePointRight(2).divide(base, 2, RoundingMode.HALF_UP) : null;
    }
    private static void add(Map<String, Totals> index, String label, BigDecimal value, long count) {
        index.merge(label, new Totals(value, count), (a, b) -> new Totals(a.amount().add(b.amount()), a.count() + b.count()));
    }
    private record Totals(BigDecimal amount, long count) {
        static final Totals EMPTY = new Totals(ZERO, 0);
        BigDecimal average() { return count == 0 ? null : amount.divide(BigDecimal.valueOf(count), 2, RoundingMode.HALF_UP); }
    }
}
