package com.playdata.calen.ledger.domain.model;

import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DateRange;
import java.time.LocalDate;

/** Component names/order also preserve the existing record string used by the admission key. */
public final class LedgerAnalysisAdmissionData {
    private LedgerAnalysisAdmissionData() {}
    public record ManualScope(String analysisLevel, LocalDate asOfDate, String comparisonPolicy,
                              DateRange selectedPrimaryRange, DateRange selectedComparisonRange,
                              Long monthlyGoalKrw) {
        public ManualScope(String analysisLevel, LocalDate asOfDate, String comparisonPolicy,
                DateRange selectedPrimaryRange, DateRange selectedComparisonRange) {
            this(analysisLevel, asOfDate, comparisonPolicy, selectedPrimaryRange, selectedComparisonRange, null);
        }
        public LedgerAiAnalysisLevel level() { return LedgerAiAnalysisLevel.of(analysisLevel); }
    }
    public record AnalysisPlan(
            LedgerAiAnalysisMode mode,
            LedgerAiAnalysisPeriod periodType,
            LedgerAiComparisonPreset comparisonPreset,
            DateRange primaryRange,
            DateRange comparisonRange,
            String focusPrompt,
            ManualScope manualScope
    ) {
        public AnalysisPlan(LedgerAiAnalysisMode mode, LedgerAiAnalysisPeriod periodType,
                            LedgerAiComparisonPreset comparisonPreset, DateRange primaryRange,
                            DateRange comparisonRange, String focusPrompt) {
            this(mode, periodType, comparisonPreset, primaryRange, comparisonRange, focusPrompt, null);
        }
        public LedgerAnalysisPreparationData.AnalysisPlan preparation() {
            var level = manualScope == null ? null : manualScope.level();
            return new LedgerAnalysisPreparationData.AnalysisPlan(mode, periodType, comparisonPreset, primaryRange,
                    comparisonRange, level == LedgerAiAnalysisLevel.STANDARD ? null : level,
                    manualScope == null ? primaryRange : manualScope.selectedPrimaryRange());
        }
        @Override public String toString() {
            String legacy = "AnalysisPlan[mode=" + mode + ", periodType=" + periodType
                    + ", comparisonPreset=" + comparisonPreset + ", primaryRange=" + primaryRange
                    + ", comparisonRange=" + comparisonRange + ", focusPrompt=" + focusPrompt;
            return legacy + (manualScope == null ? "]" : ", manualScope=" + manualScope + "]");
        }
    }
}
