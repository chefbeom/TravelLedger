package com.playdata.calen.ledger.adapter.out.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.playdata.calen.ledger.ai.*;
import com.playdata.calen.ledger.application.port.out.LedgerAnalysisWorkFormats;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.AnalysisPlan;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.ManualScope;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.Result;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import com.playdata.calen.ledger.domain.policy.LedgerAnnualReviewPolicy;
import com.playdata.calen.ledger.domain.policy.StandardAnalysisSnapshot.Finding;
import com.playdata.calen.ledger.dto.LedgerAiAnalysisResponse;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class LedgerAnnualReviewIntegrationTest {
    private static final LocalDate FROM = LocalDate.of(2026, 1, 1), TO = LocalDate.of(2026, 12, 10);
    private static final DateRange EFFECTIVE = new DateRange(FROM, TO);

    @Test void comparesElapsedDatesAndCommonMonthsAndReconcilesCategoryAndCountEffects() throws Exception {
        var mapper = new ObjectMapper().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        var sanitizer = new LedgerAiAnalysisTextSanitizer();
        var formats = new LedgerAnalysisFormats(new LedgerAiAnalysisProperties(), new LedgerAiAnalysisPayloadBuilder(sanitizer),
                new LedgerAiAnalysisJsonCodec(mapper), sanitizer, new LedgerAiAnalysisReportMerger(sanitizer));
        var scope = new ManualScope("DEEP", TO, "MATCH_ELAPSED", new DateRange(FROM, FROM.withDayOfYear(365)), null);
        var plan = new AnalysisPlan(LedgerAiAnalysisMode.PERIOD, LedgerAiAnalysisPeriod.YEAR, null, EFFECTIVE, null, null, scope);
        var facts = fixture();
        String wire = mapper.writeValueAsString(formats.prepare(plan, facts).request());
        assertThat(wire).contains("annual-yoy", "annual-quarter-4", "annual-driver-1", "annual-focus")
                .doesNotContain("fixture-private-title", "fixture-private-memo", "history-3m", "history-category-");
        String saved = formats.serializeResult(formats.response(7L, plan, facts, LedgerAnalysisWorkFormats.emptyStandardResult()));
        var result = mapper.readValue(saved, LedgerAiAnalysisResponse.class);
        var annual = result.standardReport().deepContext().annualReview();
        assertThat(annual.previousPeriod()).isEqualTo(new DateRange(FROM.minusYears(1), TO.minusYears(1)));
        assertThat(annual.year().comparableMonths()).isEqualTo(11);
        assertThat(annual.months().get(0).previous()).isNull();
        assertThat(annual.months().get(11).partial()).isTrue();
        assertThat(annual.months().get(11).previous()).isEqualByComparingTo("160000");
        assertThat(annual.quarters().get(0).comparison().comparableMonths()).isEqualTo(2);
        assertThat(annual.quarters().get(3).partial()).isTrue();
        var sum = annual.drivers().stream().map(LedgerAnnualReviewPolicy.Driver::change)
                .reduce(annual.otherChange(), BigDecimal::add);
        assertThat(sum).isEqualByComparingTo(annual.year().change());
        var driver = annual.drivers().get(0);
        assertThat(driver.label()).isEqualTo("취미");
        assertThat(driver.frequencyEffect().add(driver.sizeEffect())).isEqualByComparingTo(driver.change());
        assertThat(annual.focus().details().get(0).label()).isEqualTo("공연·전시");
        assertThat(annual.focus().topThreeShare()).isNotNull();
        assertThat(LedgerAnnualReviewPolicy.build(facts, EFFECTIVE, LedgerAiAnalysisPeriod.CUSTOM, scope.selectedPrimaryRange()))
                .isEqualTo(annual);

        // Opt-in handoff of the real server response for rendering via the browser PDF regression.
        String output = System.getenv("CALEN_TEST_ANNUAL_FIXTURE_OUTPUT");
        if (output != null && !output.isBlank()) {
            var examples = List.of(
                    new Finding("FACT", List.of("annual-yoy"), "공통 기록 월을 기준으로 지출이 늘었습니다. 한쪽에만 기록된 월은 증감 계산에서 제외했습니다.", ""),
                    new Finding("FACT", List.of("annual-quarter-2"), "분기별 비교에서 큰 차이가 나타난 구간을 먼저 확인할 수 있습니다.", ""),
                    new Finding("FACT", List.of("annual-quarter-4"), "마지막 구간은 진행 중인 월을 포함합니다. 전년에도 같은 날짜까지만 집계했습니다.", ""),
                    new Finding("INFERENCE", List.of("annual-driver-1"), "취미는 거래 빈도와 건당 지출 규모가 함께 달라졌습니다. 거래 목적이나 소비의 필요성을 이 수치만으로 알 수는 없습니다.", ""),
                    new Finding("FACT", List.of("annual-driver-2"), "다른 분류는 거래 건수와 건당 평균의 방향이 달랐습니다. 전체 금액만으로는 보이지 않는 변화입니다.", ""),
                    new Finding("RECOMMENDATION", List.of("annual-focus"), "큰 거래가 집중된 하위 분류가 우선 확인 대상입니다.", "해당 내역을 열어 일회성 구매와 반복 결제를 구분하세요.", "SHORT"),
                    new Finding("RECOMMENDATION", List.of("annual-driver-1"), "건당 지출 상승과 이용 빈도는 별도로 관리할 수 있습니다.", "다음 달 같은 분류의 건수와 건당 금액을 각각 확인하세요.", "MEDIUM"),
                    new Finding("RECOMMENDATION", List.of("annual-yoy"), "기록 누락은 장기 비교에 영향을 줄 수 있습니다.", "다음 결산 전에 월별 기록이 빠진 곳이 없는지 점검하세요.", "LONG")
            );
            var demo = new Result(true, null, null, null, null, null, null, null, null, null, null, null, null, null, null, examples);
            var json = (com.fasterxml.jackson.databind.node.ObjectNode) mapper.readTree(
                    formats.serializeResult(formats.response(7L, plan, facts, demo)));
            ((com.fasterxml.jackson.databind.node.ObjectNode) json.path("standardReport"))
                    .put("qualityReason", "검증용 합성 거래 및 예시 해석 · 사용자 실제 거래나 AI 호출 결과가 아닙니다.");
            mapper.writeValue(new java.io.File(output), json);
        }
    }

    @Test void emptyHistoryDoesNotImputeZeroOrInventGrowth() {
        var facts = fixture();
        var withoutHistory = new Dataset(null, List.of(), List.of(), List.of(), facts.expenseEntries(), List.of(), null,
                List.of(), List.of(), List.of(), Instant.EPOCH, List.of(), null);
        var annual = LedgerAnnualReviewPolicy.build(withoutHistory, EFFECTIVE, LedgerAiAnalysisPeriod.YEAR);
        assertThat(annual.year().change()).isNull();
        assertThat(annual.drivers()).isEmpty();
        assertThat(annual.focus()).isNotNull();
        assertThat(LedgerAnnualReviewPolicy.build(withoutHistory, EFFECTIVE, LedgerAiAnalysisPeriod.MONTH)).isNull();
    }

    private static Dataset fixture() {
        List<ExpenseEntryPayload> current = new ArrayList<>();
        List<DailySpend> history = new ArrayList<>();
        for (int month = 1; month <= 12; month++) {
            var date = LocalDate.of(2026, month, 4);
            current.add(entry(date, (month == 6 ? 780000 : 220000) + month * 4000L, "취미", "공연·전시"));
            current.add(entry(date.plusDays(1), 37000, "취미", "구독"));
            current.add(entry(date.plusDays(2), 72000 - month * 1000L, "식비", "외식"));
            if (month > 1) {
                history.add(new DailySpend(date.minusYears(1), BigDecimal.valueOf(90_000), 1, "취미"));
                history.add(new DailySpend(date.minusYears(1), BigDecimal.valueOf(70_000), 2, "식비"));
            }
        }
        history.add(new DailySpend(LocalDate.of(2025, 12, 20), BigDecimal.valueOf(900_000), 1, "취미"));
        current.add(entry(LocalDate.of(2026, 12, 10), 11000, "생활", "소모품"));
        return new Dataset(null, List.of(), List.of(), List.of(), current, List.of(), null, List.of(), List.of(), List.of(),
                Instant.parse("2026-12-10T12:00:00Z"), history, null);
    }

    private static ExpenseEntryPayload entry(LocalDate day, long amount, String group, String detail) {
        return new ExpenseEntryPayload(day, "구독".equals(detail) ? "검증용 구독 결제" : "fixture-private-title-" + day,
                "fixture-private-memo", BigDecimal.valueOf(amount), group, detail, null);
    }
}
