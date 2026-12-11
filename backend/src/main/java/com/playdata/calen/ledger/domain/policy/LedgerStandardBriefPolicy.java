package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.LedgerAiAnalysisPeriod;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DateRange;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.*;
import static java.math.BigDecimal.ZERO;

/** Local report facts only. First-page conclusions do not depend on provider output. */
public final class LedgerStandardBriefPolicy {
    private static final String UNCATEGORIZED = "미분류";
    private LedgerStandardBriefPolicy() {}

    public record CategoryStat(String label, long count, BigDecimal amount, BigDecimal sharePercent, BigDecimal average) {}
    public record Peak(LocalDate date, BigDecimal amount, long count) {}
    public record Month(String month, LocalDate from, LocalDate to, BigDecimal amount, long count, boolean partial) {}
    public record Brief(CategoryStat leading, CategoryStat frequent, BigDecimal topTwoShare,
            long uncategorizedCount, List<Month> months, List<Peak> peaks) {}

    public static Brief build(List<ExpenseEntryPayload> entries, DateRange period, DateRange selected, LedgerAiAnalysisPeriod type) {
        Map<LocalDate, Totals> days = new TreeMap<>();
        Map<String, Totals> categories = new TreeMap<>();
        Map<YearMonth, Totals> months = new TreeMap<>();
        for (var entry : entries == null ? List.<ExpenseEntryPayload>of() : entries) {
            var day = entry.entryDate();
            if (day == null || day.isBefore(period.from()) || day.isAfter(period.to()) || entry.amount() == null) continue;
            var label = entry.categoryGroupName();
            if (label == null || label.isBlank() || "Uncategorized".equals(label)) label = UNCATEGORIZED;
            add(days, day, entry.amount());
            add(categories, label, entry.amount());
            add(months, YearMonth.from(day), entry.amount());
        }
        var total = categories.values().stream().map(Totals::amount).reduce(ZERO, BigDecimal::add);
        var ranked = categories.entrySet().stream()
                .map(row -> category(row.getKey(), row.getValue(), total))
                .sorted(Comparator.comparing(CategoryStat::amount).reversed().thenComparing(CategoryStat::label)).toList();
        var leading = ranked.isEmpty() ? null : ranked.get(0);
        var frequent = ranked.stream().min(Comparator.comparingLong(CategoryStat::count).reversed()
                .thenComparing(Comparator.comparing(CategoryStat::amount).reversed()).thenComparing(CategoryStat::label)).orElse(null);
        var topTwo = ranked.size() < 2 ? null : percent(ranked.get(0).amount().add(ranked.get(1).amount()), total);
        var peaks = days.entrySet().stream().filter(row -> row.getValue().amount().signum() > 0)
                .sorted(Map.Entry.<LocalDate, Totals>comparingByValue(Comparator.comparing(Totals::amount)).reversed()
                        .thenComparing(Map.Entry::getKey)).limit(3)
                .map(row -> new Peak(row.getKey(), row.getValue().amount(), row.getValue().count())).toList();
        var monthSeries = isAnnual(type, selected) ? months(period, months) : List.<Month>of();
        return new Brief(leading, frequent, topTwo, categories.getOrDefault(UNCATEGORIZED, new Totals(ZERO, 0)).count(), monthSeries, peaks);
    }

    public static boolean isAnnual(LedgerAiAnalysisPeriod type, DateRange selected) {
        return type == LedgerAiAnalysisPeriod.YEAR || (type == LedgerAiAnalysisPeriod.CUSTOM && selected != null
                && ChronoUnit.DAYS.between(selected.from(), selected.to()) >= 329);
    }

    private static List<Month> months(DateRange period, Map<YearMonth, Totals> totals) {
        var rows = new ArrayList<Month>();
        for (var month = YearMonth.from(period.from()); !month.isAfter(YearMonth.from(period.to())); month = month.plusMonths(1)) {
            var start = month.atDay(1).isBefore(period.from()) ? period.from() : month.atDay(1);
            var end = month.atEndOfMonth().isAfter(period.to()) ? period.to() : month.atEndOfMonth();
            var recorded = totals.get(month);
            rows.add(new Month(month.toString(), start, end, recorded == null ? null : recorded.amount(), recorded == null ? 0 : recorded.count(),
                    !start.equals(month.atDay(1)) || !end.equals(month.atEndOfMonth())));
        }
        return List.copyOf(rows);
    }

    private static CategoryStat category(String label, Totals entry, BigDecimal total) {
        return new CategoryStat(label, entry.count(), entry.amount(), percent(entry.amount(), total),
                entry.amount().divide(BigDecimal.valueOf(entry.count()), 2, RoundingMode.HALF_UP));
    }
    private static BigDecimal percent(BigDecimal amount, BigDecimal base) {
        return base.signum() > 0 ? amount.movePointRight(2).divide(base, 2, RoundingMode.HALF_UP) : null;
    }
    private static <T> void add(Map<T, Totals> map, T key, BigDecimal amount) {
        map.merge(key, new Totals(amount, 1), (a, b) -> new Totals(a.amount().add(b.amount()), a.count() + b.count()));
    }
    private record Totals(BigDecimal amount, long count) {}
}
