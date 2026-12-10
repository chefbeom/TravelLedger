package com.playdata.calen.ledger.ai;

import com.playdata.calen.ledger.adapter.support.LedgerAnalysisPlanCodec;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.Draft;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DateRange;
import com.playdata.calen.ledger.domain.policy.LedgerAnalysisCalendarPolicy;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import com.playdata.calen.ledger.dto.LedgerAiAnalysisRequest;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class LedgerManualPlanTest {
    @Test void levelsDoNotChangeSelectedRangeAndGoalsArePartOfTheReplayKey() {
        var service = mock(LedgerAiAnalysisService.class, CALLS_REAL_METHODS);
        ReflectionTestUtils.setField(service, "aiText", mock(LedgerAiAnalysisTextSanitizer.class));
        LocalDate from = LocalDate.of(2024, 3, 4), to = from.plusDays(3);
        java.util.function.BiFunction<String, Long, LedgerAiAnalysisRequest> request = (level, goal) ->
                new LedgerAiAnalysisRequest(LedgerAiAnalysisMode.PERIOD, LedgerAiAnalysisPeriod.CUSTOM,
                        null, to, from, to, null, null, null, null, level, to, "MATCH_ELAPSED", goal);
        AnalysisPlan summary = ReflectionTestUtils.invokeMethod(service, "resolvePlan", request.apply("SUMMARY", null));
        AnalysisPlan standard = ReflectionTestUtils.invokeMethod(service, "resolvePlan", request.apply(null, null));
        AnalysisPlan deep = ReflectionTestUtils.invokeMethod(service, "resolvePlan", request.apply("DEEP", 50000L));
        AnalysisPlan differentGoal = ReflectionTestUtils.invokeMethod(service, "resolvePlan", request.apply("DEEP", 60000L));
        assertThat(summary.primaryRange()).isEqualTo(standard.primaryRange()).isEqualTo(deep.primaryRange());
        assertThat(summary.comparisonRange()).isEqualTo(new DateRange(from.minusDays(4), from.minusDays(1)));
        assertThat(standard.comparisonRange()).isNull();
        assertThat(java.util.stream.Stream.of(summary, standard, deep, differentGoal)
                .map(plan -> LedgerAnalysisPlanCodec.key(7L, "test", "test", plan))).doesNotHaveDuplicates();
        assertThat(LedgerAnalysisPlanCodec.read(LedgerAnalysisPlanCodec.write(deep))).isEqualTo(deep);
        for (var invalid : java.util.List.of(request.apply("SUMMARY", 50000L), request.apply("DEEP", 0L), request.apply("OTHER", null))) {
            assertThatThrownBy(() -> ReflectionTestUtils.invokeMethod(service, "resolvePlan", invalid))
                    .isInstanceOf(com.playdata.calen.common.exception.BadRequestException.class);
        }
    }
    @Test void futureAsOfAndEntirelyFutureSelectionAreRejected() {
        var service = mock(LedgerAiAnalysisService.class, CALLS_REAL_METHODS);
        ReflectionTestUtils.setField(service, "aiText", mock(LedgerAiAnalysisTextSanitizer.class));
        LocalDate today = LocalDate.now(java.time.ZoneId.of("Asia/Seoul"));
        var futureCutoff = new LedgerAiAnalysisRequest(LedgerAiAnalysisMode.PERIOD, LedgerAiAnalysisPeriod.DAY,
                null, today, null, null, null, null, null, null, "STANDARD", today.plusDays(1), "MATCH_ELAPSED");
        var futureDay = new LedgerAiAnalysisRequest(LedgerAiAnalysisMode.PERIOD, LedgerAiAnalysisPeriod.DAY,
                null, today.plusDays(1), null, null, null, null, null, null, "STANDARD", today, "MATCH_ELAPSED");
        assertThatThrownBy(() -> ReflectionTestUtils.invokeMethod(service, "resolvePlan", futureCutoff))
                .isInstanceOf(com.playdata.calen.common.exception.BadRequestException.class);
        assertThatThrownBy(() -> ReflectionTestUtils.invokeMethod(service, "resolvePlan", futureDay))
                .isInstanceOf(com.playdata.calen.common.exception.BadRequestException.class);
    }
    @Test void manualMonthUsesElapsedComparisonAndRetainsSelectedDates() {
        var service = mock(LedgerAiAnalysisService.class, CALLS_REAL_METHODS);
        ReflectionTestUtils.setField(service, "aiText", mock(LedgerAiAnalysisTextSanitizer.class));
        var request = new LedgerAiAnalysisRequest(LedgerAiAnalysisMode.COMPARISON, LedgerAiAnalysisPeriod.MONTH,
                LedgerAiComparisonPreset.CURRENT_MONTH_VS_PREVIOUS_MONTH, LocalDate.of(2024, 3, 10),
                null, null, null, null, null, null, "STANDARD", LocalDate.of(2024, 3, 10), "MATCH_ELAPSED");
        AnalysisPlan plan = ReflectionTestUtils.invokeMethod(service, "resolvePlan", request);
        assertThat(plan.primaryRange()).isEqualTo(new DateRange(LocalDate.of(2024, 3, 1), LocalDate.of(2024, 3, 10)));
        assertThat(plan.comparisonRange()).isEqualTo(new DateRange(LocalDate.of(2024, 2, 1), LocalDate.of(2024, 2, 10)));
        assertThat(plan.manualScope().selectedPrimaryRange().to()).isEqualTo(LocalDate.of(2024, 3, 31));
    }
    @Test void dayAndPreviousPeriodStayWithinTheirDays() {
        LocalDate anchor = LocalDate.of(2024, 3, 1);
        var draft = new Draft(LedgerAiAnalysisMode.COMPARISON, LedgerAiAnalysisPeriod.DAY,
                LedgerAiComparisonPreset.PREVIOUS_PERIOD, anchor, null, null, null, null);
        var plan = LedgerAnalysisCalendarPolicy.resolvePlan(draft, () -> anchor);
        assertThat(plan.primaryRange()).isEqualTo(new DateRange(anchor, anchor));
        assertThat(plan.comparisonRange()).isEqualTo(new DateRange(anchor.minusDays(1), anchor.minusDays(1)));
    }
    @Test void recoveryRetainsLegacyButRerunUpgradesWithoutRecalculatingDates() {
        var service = mock(LedgerAiAnalysisService.class, CALLS_REAL_METHODS);
        var old = new LedgerAiAnalysisHistory();
        old.setMode(LedgerAiAnalysisMode.PERIOD);
        old.setPeriodType(LedgerAiAnalysisPeriod.MONTH);
        old.setFromDate(LocalDate.of(2024, 2, 1));
        old.setToDate(LocalDate.of(2024, 2, 29));
        AnalysisPlan recovery = ReflectionTestUtils.invokeMethod(service, "planFromHistory", old, false);
        AnalysisPlan rerun = ReflectionTestUtils.invokeMethod(service, "planFromHistory", old, true);
        assertThat(recovery.manualScope()).isNull();
        assertThat(rerun.manualScope()).isNotNull();
        assertThat(rerun.primaryRange()).isEqualTo(recovery.primaryRange());
        old.setExecutionPlanJson(LedgerAnalysisPlanCodec.write(rerun));
        AnalysisPlan restored = ReflectionTestUtils.invokeMethod(service, "planFromHistory", old, false);
        assertThat(restored).isEqualTo(rerun);
    }
    @Test void weeklyPresetRemainsLastCompletedWeek() {
        var date = LocalDate.of(2026, 12, 10);
        var draft = new Draft(LedgerAiAnalysisMode.COMPARISON, LedgerAiAnalysisPeriod.WEEK,
                LedgerAiComparisonPreset.PREVIOUS_WEEK, date, null, null, null, null);
        var plan = LedgerAnalysisCalendarPolicy.resolvePlan(draft, () -> date);
        assertThat(plan.primaryRange()).isEqualTo(new DateRange(LocalDate.of(2026, 11, 30), LocalDate.of(2026, 12, 6)));
    }
    @Test void storedPlanRoundTripsAndClosedPeriodKeyDoesNotChangeTomorrow() {
        var range = new DateRange(LocalDate.of(2026, 11, 1), LocalDate.of(2026, 11, 30));
        var first = new AnalysisPlan(LedgerAiAnalysisMode.PERIOD, LedgerAiAnalysisPeriod.MONTH, null, range, null, "",
                new ManualScope("STANDARD", LocalDate.of(2026, 12, 9), "MATCH_ELAPSED", range, null));
        var next = new AnalysisPlan(first.mode(), first.periodType(), null, range, null, "",
                new ManualScope("STANDARD", LocalDate.of(2026, 12, 10), "MATCH_ELAPSED", range, null));
        assertThat(LedgerAnalysisPlanCodec.read(LedgerAnalysisPlanCodec.write(first))).isEqualTo(first);
        assertThat(LedgerAnalysisPlanCodec.key(1L, "provider", "model", first))
                .isEqualTo(LedgerAnalysisPlanCodec.key(1L, "provider", "model", next));
        var otherPolicy = new AnalysisPlan(first.mode(), first.periodType(), null, range, null, "",
                new ManualScope("STANDARD", LocalDate.of(2026, 12, 9), "AS_SELECTED", range, null));
        assertThat(LedgerAnalysisPlanCodec.key(1L, "provider", "model", first))
                .isNotEqualTo(LedgerAnalysisPlanCodec.key(1L, "provider", "model", otherPolicy));
    }
}
