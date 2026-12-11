package com.playdata.calen.ledger.adapter.support;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.AnalysisPlan;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.ManualScope;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;

/** Stable, versioned persisted execution plan; never derive it again during recovery. */
public final class LedgerAnalysisPlanCodec {
    private static final ObjectMapper MAPPER = new ObjectMapper().findAndRegisterModules()
            .addMixIn(ManualScope.class, ScopeJson.class);
    private interface ScopeJson {
        @JsonInclude(JsonInclude.Include.NON_NULL) Long monthlyGoalKrw();
    }
    private LedgerAnalysisPlanCodec() {}
    public static String write(AnalysisPlan plan) {
        try { return MAPPER.writeValueAsString(plan); }
        catch (Exception e) { throw new IllegalStateException("Cannot serialize analysis plan", e); }
    }
    public static AnalysisPlan read(String json) {
        try { return MAPPER.readValue(json, AnalysisPlan.class); }
        catch (Exception e) { throw new IllegalStateException("Cannot deserialize analysis plan", e); }
    }
    public static String key(Long owner, String provider, String model, AnalysisPlan plan) {
        try {
            var scope = plan.manualScope();
            AnalysisPlan canonical = plan;
            if (scope != null && scope.asOfDate().isAfter(scope.selectedPrimaryRange().to())) {
                var normalized = new com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.ManualScope(
                        scope.analysisLevel(), scope.selectedPrimaryRange().to(), scope.comparisonPolicy(),
                        scope.selectedPrimaryRange(), scope.selectedComparisonRange(), scope.monthlyGoalKrw());
                canonical = new AnalysisPlan(plan.mode(), plan.periodType(), plan.comparisonPreset(), plan.primaryRange(),
                        plan.comparisonRange(), plan.focusPrompt(), normalized);
            }
            String version = scope == null ? "standard-report-v1" : switch (scope.level()) {
                case DEEP -> "deep-report-v2";
                case SUMMARY -> "summary-report-v2";
                default -> "standard-report-v1";
            };
            String input = version + "|" + owner + "|" + provider + "|" + model + "|" + write(canonical);
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}
