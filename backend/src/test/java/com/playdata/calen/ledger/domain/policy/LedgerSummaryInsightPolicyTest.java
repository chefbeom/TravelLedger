package com.playdata.calen.ledger.domain.policy;

import static org.assertj.core.api.Assertions.assertThat;

import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import com.playdata.calen.ledger.domain.policy.StandardAnalysisSnapshot.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

class LedgerSummaryInsightPolicyTest {
    @Test void netDecreaseUsesLeadingDecreaseRatherThanLargestOffsettingIncrease() {
        var current = List.of(entry("취미", 180), entry("식비", 20), entry("교통비", 10));
        var prior = List.of(entry("취미", 50), entry("식비", 100), entry("교통비", 80));
        var change = LedgerSummaryInsightPolicy.compare(current, prior, snapshot(210, 3, 230, 3, "TOTAL"));
        assertThat(change.driverLabel()).isEqualTo("식비");
        assertThat(change.driverChange()).isEqualByComparingTo("-80");
        assertThat(change.countEffect()).isEqualByComparingTo("0");
        assertThat(change.amountEffect()).isEqualByComparingTo("-20");
    }

    @Test void sameNetStillReportsOffsettingCategoryChangesButUnequalOrMissingPeriodsDoNot() {
        var current = List.of(entry("취미", 80), entry("식비", 20));
        var prior = List.of(entry("취미", 20), entry("식비", 80));
        var equal = LedgerSummaryInsightPolicy.compare(current, prior, snapshot(100, 2, 100, 2, "TOTAL"));
        assertThat(equal.driverChange().abs()).isEqualByComparingTo("60");
        assertThat(equal.countEffect().add(equal.amountEffect())).isEqualByComparingTo("0");
        assertThat(LedgerSummaryInsightPolicy.compare(current, prior, snapshot(100, 2, 100, 2, "DAILY_AVERAGE"))).isNull();
        assertThat(LedgerSummaryInsightPolicy.compare(current, List.of(), snapshot(100, 2, 0, 0, "TOTAL"))).isNull();
    }

    private ExpenseEntryPayload entry(String category, int amount) {
        return new ExpenseEntryPayload(LocalDate.of(2026, 1, 1), null, null,
                BigDecimal.valueOf(amount), category, null, null);
    }

    private Snapshot snapshot(int total, long count, int prior, long priorCount, String basis) {
        return new Snapshot(new Metrics(BigDecimal.valueOf(total), count, null),
                new Comparison(BigDecimal.valueOf(prior), priorCount, null, null, basis), List.of(),
                List.of(), List.of(), "SUMMARY", null, null);
    }
}
