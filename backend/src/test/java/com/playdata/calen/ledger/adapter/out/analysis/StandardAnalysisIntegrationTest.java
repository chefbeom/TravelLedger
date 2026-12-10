package com.playdata.calen.ledger.adapter.out.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.playdata.calen.ledger.ai.*;
import com.playdata.calen.ledger.adapter.in.ai.LedgerAnalysisBoundaryMapper;
import com.playdata.calen.ledger.adapter.support.LedgerAnalysisHistoryMapper;
import com.playdata.calen.ledger.application.port.out.LedgerAnalysisWorkFormats;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import com.playdata.calen.ledger.domain.policy.StandardAnalysisSnapshot;
import com.playdata.calen.ledger.dto.LedgerAiAnalysisResponse;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;

class StandardAnalysisIntegrationTest {
    @Test void deepWireExcludesPriorActionsAndRawTransactionsButHistoryRetainsReportContext() throws Exception {
        var mapper = new ObjectMapper().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        var text = new LedgerAiAnalysisTextSanitizer();
        var formats = new LedgerAnalysisFormats(new LedgerAiAnalysisProperties(), new LedgerAiAnalysisPayloadBuilder(text),
                new LedgerAiAnalysisJsonCodec(mapper), text, new LedgerAiAnalysisReportMerger(text));
        var from = LocalDate.of(2026, 8, 1);
        var period = new DateRange(from, from.plusDays(120));
        var plan = new com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.AnalysisPlan(LedgerAiAnalysisMode.PERIOD,
                LedgerAiAnalysisPeriod.CUSTOM, null, period, null, "지출 패턴", new ManualScope("DEEP", period.to(), "MATCH_ELAPSED", period, null, 1000L));
        var expense = new ExpenseEntryPayload(from, "private-txn-title", "private-txn-memo", new BigDecimal("5000"), "식비", null, null);
        var prior = new PriorReview(52L, new DateRange(from.minusDays(2), from.minusDays(1)), BigDecimal.TEN, List.of("private-prior-action"));
        var data = new Dataset(null, List.of(), List.of(), List.of(), List.of(expense, expense), List.of(), null, List.of(), List.of(), List.of(), Instant.EPOCH,
                List.of(new DailySpend(from.minusDays(1), BigDecimal.TEN, 1)), prior);
        var wire = mapper.writeValueAsString(formats.prepare(plan, data).request());
        assertThat(wire).contains("DEEP", "MONTH", "prior-daily", "지출 패턴")
                .doesNotContain("private-txn-title", "private-txn-memo", "private-prior-action", "\"historyId\":52", "goal-gap");
        var findings = List.of(new StandardAnalysisSnapshot.Finding("RECOMMENDATION", List.of("prior-daily"), "이전 내역과 비교할 수 있습니다.", "지난 내역을 점검하세요.", "SHORT"),
                new StandardAnalysisSnapshot.Finding("FACT", List.of("goal-gap"), "목표 차이가 있습니다.", ""));
        var remote = new com.playdata.calen.ledger.domain.model.LedgerAnalysisData.Result(
                true, null, null, null, null, null, null, null, null, null, null, null, null, null, null, findings);
        var response = formats.response(9L, plan, data, remote);
        var reloaded = mapper.readValue(formats.serializeResult(response), LedgerAiAnalysisResponse.class).standardReport();
        assertThat(reloaded.analysisLevel()).isEqualTo("DEEP");
        assertThat(reloaded.quality()).isEqualTo("AI_PARTIAL");
        assertThat(reloaded.findings()).singleElement().satisfies(finding -> assertThat(finding.horizon()).isEqualTo("SHORT"));
        assertThat(reloaded.trend()).hasSize(4);
        assertThat(reloaded.deepContext().previous().actions()).containsExactly("private-prior-action");
        assertThat(reloaded.deepContext().scenario().monthlyGap()).isNull();
    }

    @Test void manualPayloadAndHistoryRoundTripUseSameGroundedStatistics() throws Exception {
        var mapper = new ObjectMapper().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        var text = new LedgerAiAnalysisTextSanitizer();
        var formats = new LedgerAnalysisFormats(new LedgerAiAnalysisProperties(), new LedgerAiAnalysisPayloadBuilder(text),
                new LedgerAiAnalysisJsonCodec(mapper), text, new LedgerAiAnalysisReportMerger(text));
        var date = LocalDate.of(2026, 1, 2);
        var primary = new DateRange(date.minusDays(1), date);
        var previous = new DateRange(date.minusDays(3), date.minusDays(2));
        var scope = new ManualScope("STANDARD", date, "MATCH_ELAPSED", primary, previous);
        var plan = new com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.AnalysisPlan(LedgerAiAnalysisMode.COMPARISON, LedgerAiAnalysisPeriod.MONTH,
                LedgerAiComparisonPreset.CUSTOM, primary, previous, "식비를 살펴봐 주세요", scope);
        var expense = new ExpenseEntryPayload(date, "fixture-private-title", "fixture-private-memo", new BigDecimal("100"), "식비", null, null);
        var prior = new ExpenseEntryPayload(previous.from(), "fixture-prior-title", null, new BigDecimal("20"), "식비", null, null);
        var overview = new com.playdata.calen.ledger.domain.model.LedgerAnalysisData.Overview(primary.from(), primary.to(), BigDecimal.ZERO, new BigDecimal("100"), BigDecimal.ZERO, 1);
        var facts = new Dataset(overview, List.of(), List.of(), List.of(), List.of(expense, expense), List.of(), null, List.of(), List.of(), List.of(prior));
        var payload = formats.buildPayload(plan, LedgerAnalysisFormats.dataset(facts));
        var request = LedgerAnalysisBoundaryMapper.toRequest(payload);
        String wire = mapper.writeValueAsString(request);
        assertThat(wire).contains("travelledger.ledger-ai-standard.v1", "식비", "살펴봐", "growth-1", "recurring-1")
                .doesNotContain("fixture-private-title", "fixture-private-memo", "fixture-prior-title");
        var response = formats.buildResponse(1L, plan, LedgerAnalysisFormats.dataset(facts), LedgerAnalysisWorkFormats.emptyStandardResult());
        assertThat(response.standardReport().quality()).isEqualTo("STATS_ONLY");
        assertThat(response.standardReport().capturedAt()).isEqualTo(facts.capturedAt());
        assertThat(response.totalExpense()).isEqualByComparingTo("200");
        assertThat(response.report().improvementActions()).isEmpty();
        String saved = mapper.writeValueAsString(LedgerAnalysisHistoryMapper.response(LedgerAnalysisHistoryMapper.facts(response)));
        var reloaded = mapper.readValue(saved, LedgerAiAnalysisResponse.class);
        assertThat(reloaded.standardReport()).isEqualTo(response.standardReport());
        assertThat(reloaded.standardReport().trend()).hasSize(2);
    }
}
