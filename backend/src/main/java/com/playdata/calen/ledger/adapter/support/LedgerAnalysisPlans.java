package com.playdata.calen.ledger.adapter.support;

import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.ledger.domain.LedgerAiAnalysisHistory;
import com.playdata.calen.ledger.domain.LedgerAiAnalysisLevel;
import com.playdata.calen.ledger.domain.LedgerAiComparisonPreset;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.AnalysisPlan;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.ManualScope;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DateRange;
import com.playdata.calen.ledger.domain.policy.LedgerAnalysisCalendarPolicy;
import com.playdata.calen.ledger.dto.LedgerAiAnalysisRequest;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.function.UnaryOperator;

/** Builds the execution plan from an API request or a stored history; the caller supplies the focus-prompt redaction. */
public final class LedgerAnalysisPlans {
    private LedgerAnalysisPlans() {}

    public static AnalysisPlan resolve(LedgerAiAnalysisRequest request, UnaryOperator<String> normalizeFocusPrompt) {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Seoul"));
        var resolved = LedgerAnalysisCalendarPolicy.resolvePlan(LedgerAnalysisPreparationMapper.draft(request),
                () -> today);
        var compare = resolved.comparisonRange();
        if (resolved.comparisonPreset() == LedgerAiComparisonPreset.WEEKLY_DIGEST) {
            return new AnalysisPlan(resolved.mode(), resolved.periodType(), resolved.comparisonPreset(),
                    resolved.primaryRange(), compare, normalizeFocusPrompt.apply(request.focusPrompt()));
        }
        LedgerAiAnalysisLevel level;
        try { level = LedgerAiAnalysisLevel.of(request.analysisLevel()); }
        catch (IllegalArgumentException invalidLevel) { throw new BadRequestException("지원하지 않는 분석 수준입니다."); }
        Long goal = request.monthlyGoalKrw();
        if (goal != null && (level != LedgerAiAnalysisLevel.DEEP || goal < 1 || goal > 1_000_000_000L)) {
            throw new BadRequestException("월 지출 목표는 심화 분석에서 1원부터 10억원까지 입력할 수 있습니다.");
        }
        String policy = request.comparisonPolicy() == null ? "MATCH_ELAPSED" : request.comparisonPolicy();
        if (!"MATCH_ELAPSED".equals(policy) && !"AS_SELECTED".equals(policy))
            throw new BadRequestException("Invalid comparison policy.");
        LocalDate asOf = request.asOfDate() == null ? today : request.asOfDate();
        if (asOf.isAfter(today)) throw new BadRequestException("Analysis date cannot be in the future.");
        DateRange selected = resolved.primaryRange();
        if (selected.from().isAfter(asOf)) throw new BadRequestException("No dates are available for analysis.");
        DateRange effective = new DateRange(selected.from(), selected.to().isAfter(asOf) ? asOf : selected.to());
        DateRange effectiveCompare = compare;
        if (compare == null && level == LedgerAiAnalysisLevel.SUMMARY) {
            effectiveCompare = LedgerAnalysisCalendarPolicy.summaryComparison(resolved.periodType(), selected, effective);
        }
        if (compare != null) {
            if (compare.from().isAfter(asOf)) throw new BadRequestException("No comparison dates are available.");
            LocalDate end = compare.to().isAfter(asOf) ? asOf : compare.to();
            boolean automatic = resolved.comparisonPreset() != LedgerAiComparisonPreset.CUSTOM;
            boolean partial = effective.to().isBefore(selected.to());
            if (automatic && partial && "MATCH_ELAPSED".equals(policy)
                    && resolved.comparisonPreset() != LedgerAiComparisonPreset.MONTH_VS_PREVIOUS_3_MONTHS) {
                LocalDate matched = compare.from().plusDays(ChronoUnit.DAYS.between(effective.from(), effective.to()));
                if (matched.isBefore(end)) end = matched;
            }
            effectiveCompare = new DateRange(compare.from(), end);
        }
        return new AnalysisPlan(resolved.mode(), resolved.periodType(), resolved.comparisonPreset(),
                effective, effectiveCompare, normalizeFocusPrompt.apply(request.focusPrompt()),
                new ManualScope(level.name(), asOf, policy, selected, compare, goal));
    }

    public static AnalysisPlan fromHistory(LedgerAiAnalysisHistory history, boolean upgradeLegacy) {
        if (history.getExecutionPlanJson() != null) return LedgerAnalysisPlanCodec.read(history.getExecutionPlanJson());
        DateRange primary = new DateRange(history.getFromDate(), history.getToDate());
        DateRange comparison = history.getCompareFromDate() == null ? null : new DateRange(history.getCompareFromDate(), history.getCompareToDate());
        var scope = !upgradeLegacy || history.getComparisonPreset() == LedgerAiComparisonPreset.WEEKLY_DIGEST
                ? null : new ManualScope("STANDARD", history.getToDate(), "AS_SELECTED", primary, comparison);
        return new AnalysisPlan(history.getMode(), history.getPeriodType(), history.getComparisonPreset(), primary, comparison, history.getFocusPrompt(), scope);
    }
}
