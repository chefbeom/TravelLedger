package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DateRange;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;

/** Captured private expense rows. This type belongs to the saved report, never the provider snapshot. */
public final class LedgerDeepEvidencePolicy {
    private LedgerDeepEvidencePolicy() {}

    public record Appendix(List<Period> periods) {}
    public record Period(String key, DateRange range, BigDecimal total, List<Row> rows) {}
    public record Row(String ref, LocalDate date, String title, String category, String detail,
            String payment, BigDecimal amount, List<String> evidenceIds) {}

    public static Appendix build(DateRange current, List<ExpenseEntryPayload> entries, DateRange comparison,
            List<ExpenseEntryPayload> comparisonEntries, List<ExpenseEntryPayload> annualPrior,
            StandardAnalysisSnapshot.Snapshot snapshot) {
        var annual = snapshot.deepContext().annualReview();
        var matchedMonths = new HashSet<Integer>();
        var drivers = new HashMap<String, String>();
        if (annual != null) {
            annual.months().stream().filter(m -> m.current() != null && m.previous() != null)
                    .forEach(month -> matchedMonths.add(month.number()));
            for (int i = 0; i < annual.drivers().size(); i++) drivers.put(annual.drivers().get(i).label(), "annual-driver-" + (i + 1));
        }
        var groups = new ArrayList<Period>();
        boolean combined = comparison != null && annual != null && annualPrior != null && comparison.equals(annual.previousPeriod());
        groups.add(period("current", "A", current, entries, snapshot, annual, matchedMonths, drivers, true, annualPrior != null, false));
        if (annual != null && annualPrior != null) {
            groups.add(period("prior", "B", annual.previousPeriod(), annualPrior, snapshot, annual, matchedMonths, drivers, false, true, combined));
        }
        if (comparison != null && !combined) {
            groups.add(period("comparison", "C", comparison, comparisonEntries, snapshot, annual, matchedMonths, drivers, false, false, true));
        }
        return new Appendix(List.copyOf(groups));
    }

    private static Period period(String key, String prefix, DateRange range, List<ExpenseEntryPayload> entries,
            StandardAnalysisSnapshot.Snapshot snapshot, LedgerAnnualReviewPolicy.Review annual, Set<Integer> matched,
            Map<String, String> drivers, boolean current, boolean annualGroup, boolean comparison) {
        var rows = entries.stream().filter(e -> e.entryDate() != null && !e.entryDate().isBefore(range.from()) && !e.entryDate().isAfter(range.to()))
                .sorted(Comparator.comparing(ExpenseEntryPayload::entryDate).thenComparing(e -> amount(e.amount()), Comparator.reverseOrder())).toList();
        Map<String, List<String>> byCategory = new HashMap<>(), byTitle = new HashMap<>();
        for (var evidence : snapshot.evidence()) {
            var id = evidence.id();
            if ((current && id.startsWith("category-")) || (comparison && id.startsWith("comparison-category-"))
                    || ((current || comparison) && id.startsWith("growth-"))) {
                byCategory.computeIfAbsent(evidence.label(), ignored -> new ArrayList<>()).add(id);
            } else if (current && id.startsWith("recurring-")) {
                byTitle.computeIfAbsent(evidence.label(), ignored -> new ArrayList<>()).add(id);
            }
        }
        var focus = current && annual != null ? annual.focus() : null;
        var focusRows = new HashSet<Integer>();
        if (focus != null) {
            java.util.stream.IntStream.range(0, rows.size()).boxed()
                    .filter(i -> focus.label().equals(annualCategory(rows.get(i).categoryGroupName())))
                    .sorted(Comparator.comparing(i -> amount(rows.get(i).amount()), Comparator.reverseOrder()))
                    .limit(3).forEach(focusRows::add);
        }
        var result = new ArrayList<Row>(rows.size());
        BigDecimal total = BigDecimal.ZERO;
        for (int i = 0; i < rows.size(); i++) {
            var entry = rows.get(i);
            var category = entry.categoryGroupName() == null || entry.categoryGroupName().isBlank() ? "미분류" : entry.categoryGroupName();
            var tags = new ArrayList<String>();
            if (current) tags.add("total");
            if (comparison) tags.add("comparison-total");
            tags.addAll(byCategory.getOrDefault(category, List.of()));
            if (entry.title() != null) tags.addAll(byTitle.getOrDefault(entry.title().trim(), List.of()));
            int month = entry.entryDate().getMonthValue();
            if (annualGroup && matched.contains(month)) {
                tags.add("annual-yoy");
                tags.add("annual-quarter-" + ((month + 2) / 3));
                var driver = drivers.get(annualCategory(category));
                if (driver != null) tags.add(driver);
            }
            if (focusRows.contains(i)) tags.add("annual-focus");
            var value = amount(entry.amount());
            total = total.add(value);
            result.add(new Row(prefix + "-" + (i + 1), entry.entryDate(), entry.title(), annualCategory(category),
                    annualCategory(entry.categoryDetailName()), entry.paymentMethodName(), value, List.copyOf(tags)));
        }
        return new Period(key, range, total, List.copyOf(result));
    }

    private static String annualCategory(String value) {
        return value == null || value.isBlank() || "Uncategorized".equals(value) ? "미분류" : value;
    }

    private static BigDecimal amount(BigDecimal value) { return value == null ? BigDecimal.ZERO : value; }
}
