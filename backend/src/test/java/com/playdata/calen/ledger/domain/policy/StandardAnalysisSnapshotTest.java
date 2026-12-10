package com.playdata.calen.ledger.domain.policy;

import static org.junit.jupiter.api.Assertions.*;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;
import java.time.LocalDate;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;

class StandardAnalysisSnapshotTest {
    @Test void fillsEmptyDatesAndUsesUnroundedDailyValuesForComparison() {
        var from = LocalDate.of(2026, 1, 1);
        var current = List.of(new ExpenseEntryPayload(from, null, null, BigDecimal.ONE, "식비", null, null));
        var previous = List.of(new ExpenseEntryPayload(from.minusDays(1), null, null, BigDecimal.ONE, "식비", null, null));
        var data = new Dataset(null, List.of(), List.of(), List.of(), current, List.of(), null, List.of(), List.of(), previous);
        var snapshot = StandardAnalysisSnapshot.build(data, new DateRange(from, from.plusDays(2)), new DateRange(from.minusDays(2), from.minusDays(1)));
        assertEquals(3, snapshot.trend().size());
        assertEquals(0, snapshot.trend().get(1).amount().signum());
        assertEquals(0, new BigDecimal("-33.33").compareTo(snapshot.comparison().deltaPercent()));
    }
    @Test void rejectsUnknownEvidenceAndNumericClaimsWithoutLosingValidFindings() {
        var evidence = List.of(new StandardAnalysisSnapshot.Evidence("total", "총 지출", BigDecimal.TEN, 1, null));
        var valid = new StandardAnalysisSnapshot.Finding("FACT", List.of("total"), "지출이 있었습니다.", "내역을 확인하세요.");
        var unknown = new StandardAnalysisSnapshot.Finding("FACT", List.of("missing"), "지출이 있습니다.", null);
        var numeric = new StandardAnalysisSnapshot.Finding("FACT", List.of("total"), "100원 지출했습니다.", null);
        var result = StandardAnalysisSnapshot.validate(List.of(valid, unknown, numeric), evidence);
        assertEquals("AI_PARTIAL", result.quality());
        assertEquals(List.of(valid), result.findings());
        assertEquals("STATS_ONLY", StandardAnalysisSnapshot.validate(List.of(unknown), evidence).quality());
    }
}
