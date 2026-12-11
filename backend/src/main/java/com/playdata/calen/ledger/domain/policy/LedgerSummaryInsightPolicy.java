package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Contributions for the private one-page summary; no transaction descriptions or provider fields. */
public final class LedgerSummaryInsightPolicy {
    private LedgerSummaryInsightPolicy() {}

    public record Change(String driverLabel, BigDecimal driverChange,
                         BigDecimal countEffect, BigDecimal amountEffect) {}

    public static Change compare(List<ExpenseEntryPayload> current, List<ExpenseEntryPayload> prior,
                                 StandardAnalysisSnapshot.Snapshot snapshot) {
        var previous = snapshot.comparison();
        if (previous == null || !"TOTAL".equals(previous.basis()) || previous.expenseCount() == 0
                || snapshot.metrics().expenseCount() == 0) return null;

        Map<String, BigDecimal> changes = new TreeMap<>();
        accumulate(changes, current, false);
        accumulate(changes, prior, true);
        BigDecimal net = snapshot.metrics().totalExpense().subtract(previous.totalExpense());
        // Choose the main contributor in the direction of the net change, not an offsetting category.
        var driver = changes.entrySet().stream()
                .filter(row -> net.signum() == 0 ? row.getValue().signum() != 0 : row.getValue().signum() == net.signum())
                .max(Map.Entry.comparingByValue((a, b) -> a.abs().compareTo(b.abs()))).orElse(null);
        BigDecimal countEffect = previous.totalExpense()
                .multiply(BigDecimal.valueOf(snapshot.metrics().expenseCount() - previous.expenseCount()))
                .divide(BigDecimal.valueOf(previous.expenseCount()), 2, RoundingMode.HALF_UP);
        return new Change(driver == null ? null : driver.getKey(), driver == null ? null : driver.getValue(),
                countEffect, net.subtract(countEffect));
    }

    private static void accumulate(Map<String, BigDecimal> changes, List<ExpenseEntryPayload> entries, boolean subtract) {
        for (var entry : entries) {
            if (entry.amount() == null) continue;
            String label = entry.categoryGroupName();
            if (label == null || label.isBlank()) label = "미분류";
            changes.merge(label, subtract ? entry.amount().negate() : entry.amount(), BigDecimal::add);
        }
    }
}
