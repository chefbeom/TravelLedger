package com.playdata.calen.ledger.adapter.out.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.playdata.calen.ledger.ai.*;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.AnalysisPlan;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisAdmissionData.ManualScope;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.Result;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import com.playdata.calen.ledger.domain.policy.LedgerStandardBriefPolicy;
import com.playdata.calen.ledger.domain.policy.StandardAnalysisSnapshot.Finding;
import com.playdata.calen.ledger.dto.LedgerAiAnalysisResponse;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;

class LedgerGeneralReportIntegrationTest {
    private static final LocalDate START = LocalDate.of(2026, 1, 1), END = LocalDate.of(2026, 12, 10);
    private static final DateRange EFFECTIVE = new DateRange(START, END);
    private static final DateRange SELECTED = new DateRange(START, LocalDate.of(2026, 12, 31));

    @Test void annualGeneralReportReconcilesMonthlyTotalsAndSeparatesFactsInferenceAndNextSteps() throws Exception {
        var mapper = new ObjectMapper().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        var sanitizer = new LedgerAiAnalysisTextSanitizer();
        var formats = new LedgerAnalysisFormats(new LedgerAiAnalysisProperties(), new LedgerAiAnalysisPayloadBuilder(sanitizer),
                new LedgerAiAnalysisJsonCodec(mapper), sanitizer, new LedgerAiAnalysisReportMerger(sanitizer));
        var plan = new AnalysisPlan(LedgerAiAnalysisMode.PERIOD, LedgerAiAnalysisPeriod.YEAR, null, EFFECTIVE, null, null,
                new ManualScope("STANDARD", END, "MATCH_ELAPSED", SELECTED, null));
        var facts = new Dataset(null, List.of(), List.of(), List.of(), entries(), List.of(), null, List.of(), List.of(), List.of(),
                Instant.parse("2026-12-10T12:00:00Z"), List.of(), null);
        var evidence = formats.prepare(plan, facts).request().standardSnapshot().evidence();
        var hobby = evidence.stream().filter(e -> e.label().equals("취미")).findFirst().orElseThrow().id();
        var food = evidence.stream().filter(e -> e.label().equals("식비")).findFirst().orElseThrow().id();
        var uncategorized = evidence.stream().filter(e -> e.label().equals("미분류")).findFirst().orElseThrow().id();
        var recurring = evidence.stream().filter(e -> e.id().startsWith("recurring-")).toList();
        assertThat(recurring.get(0).label()).isEqualTo("recurring-1");
        assertThat(recurring.get(0).count()).isGreaterThan(recurring.get(1).count());
        var mockFindings = List.of(
                new Finding("FACT", List.of(hobby, food), "가장 지출이 큰 분류와 거래가 가장 잦은 분류는 서로 다릅니다.", ""),
                new Finding("FACT", List.of(hobby), "일부 큰 거래에 지출이 집중되었을 가능성이 있습니다. 건당 평균만으로는 단정할 수 없습니다.", ""),
                new Finding("RECOMMENDATION", List.of(hobby), "금액 비중이 큰 분류부터 확인할 수 있습니다.", "취미 내역을 금액순으로 보고 일회성 구매와 반복 지출을 구분하세요."),
                new Finding("RECOMMENDATION", List.of(uncategorized), "미분류 기록을 먼저 정리하면 분류 비교가 명확해집니다.", "미분류 내역을 열어 빠진 분류를 지정하세요."),
                new Finding("RECOMMENDATION", List.of(recurring.get(0).id(), recurring.get(1).id()), "반복 횟수만으로 자동 결제 여부는 알 수 없습니다.", "충전은 일반 반복 지출로 보고, 구독 여부는 등록 내역에서 확인하세요.")
        );
        var ai = new Result(true, null, null, null, null, null, null, null, null, null, null, null, null, null, null, mockFindings);
        var saved = formats.serializeResult(formats.response(7L, plan, facts, ai));
        var result = mapper.readValue(saved, LedgerAiAnalysisResponse.class);
        var report = result.standardReport();
        assertThat(report.evidence().stream().filter(item -> item.id().equals("recurring-1")).findFirst().orElseThrow().label())
                .isEqualTo("검증용 교통 충전");
        var brief = report.standardBrief();
        assertThat(brief.leading().label()).isEqualTo("취미");
        assertThat(brief.frequent().label()).isEqualTo("식비");
        assertThat(brief.uncategorizedCount()).isEqualTo(2);
        assertThat(report.findings().stream().map(Finding::kind)).containsExactly("FACT", "INFERENCE",
                "RECOMMENDATION", "RECOMMENDATION", "RECOMMENDATION");
        assertThat(brief.months()).hasSize(12);
        assertThat(brief.months().get(0).amount()).isNull();
        assertThat(brief.months().get(11).partial()).isTrue();
        assertThat(brief.months().get(11).to()).isEqualTo(END);
        assertThat(brief.months().stream().map(LedgerStandardBriefPolicy.Month::amount).filter(Objects::nonNull)
                .reduce(BigDecimal.ZERO, BigDecimal::add)).isEqualByComparingTo(report.metrics().totalExpense());
        assertThat(brief.peaks()).extracting(LedgerStandardBriefPolicy.Peak::date)
                .containsExactly(LocalDate.of(2026, 6, 7), LocalDate.of(2026, 9, 16), LocalDate.of(2026, 12, 8));
        assertThat(brief.peaks().get(0).count()).isEqualTo(2);
        assertThat(report.trend()).hasSize(11);

        String output = System.getenv("CALEN_TEST_GENERAL_FIXTURE_OUTPUT");
        if (output != null && !output.isBlank()) {
            var print = (ObjectNode) mapper.readTree(saved);
            ((ObjectNode) print.path("standardReport"))
                    .put("qualityReason", "검증용 합성 거래 및 예시 해석 · 실제 사용자 거래나 AI 호출 결과가 아닙니다.");
            mapper.writeValue(new java.io.File(output), print);
        }
    }

    @Test void shortAnalysisKeepsDayChartAndCustomAnnualBoundsFlagBothPartialMonths() {
        var shortRange = new DateRange(END.minusDays(6), END);
        var shortReport = LedgerStandardBriefPolicy.build(entries(), shortRange, shortRange, LedgerAiAnalysisPeriod.WEEK);
        assertThat(shortReport.months()).isEmpty();
        var rolling = new DateRange(LocalDate.of(2026, 2, 10), LocalDate.of(2027, 2, 9));
        var clipped = new DateRange(rolling.from(), END);
        var longReport = LedgerStandardBriefPolicy.build(entries(), clipped, rolling, LedgerAiAnalysisPeriod.CUSTOM);
        assertThat(longReport.months()).hasSize(11);
        assertThat(longReport.months().get(0).partial()).isTrue();
        assertThat(longReport.months().get(10).partial()).isTrue();
        assertThat(longReport.peaks()).allSatisfy(day -> assertThat(day.date()).isBetween(clipped.from(), clipped.to()));
    }

    static List<ExpenseEntryPayload> entries() {
        var list = new ArrayList<ExpenseEntryPayload>();
        for (int month = 2; month <= 12; month++) {
            var date = LocalDate.of(2026, month, 3);
            list.add(entry(date, 135000 + month * 8500L, "취미", "검증용 문화비 " + date));
            list.add(entry(date.plusDays(1), 18000 + month * 400L, "식비", "검증용 식사 " + date));
            list.add(entry(date.plusDays(2), 25000, "식비", "검증용 외식 " + date));
            list.add(entry(date.plusDays(3), 29000, "교통비", "검증용 교통 충전"));
            if (month != 12) list.add(entry(date.plusDays(4), 8000, "취미", "검증용 구독 후보"));
            if (month >= 9 && month <= 11) list.add(entry(date.plusDays(5), 17000, "식비", "검증용 장보기 " + date));
        }
        list.add(entry(LocalDate.of(2026, 6, 7), 1350000, "취미", "검증용 큰 지출"));
        list.add(entry(LocalDate.of(2026, 9, 16), 930000, "생활", "검증용 지출"));
        list.add(entry(LocalDate.of(2026, 12, 8), 580000, "취미", "검증용 여가비"));
        list.add(entry(LocalDate.of(2026, 12, 9), 13000, "미분류", "검증용 미분류 가"));
        list.add(entry(LocalDate.of(2026, 12, 10), 26000, "미분류", "검증용 미분류 나"));
        list.add(entry(LocalDate.of(2026, 9, 7), 38500, "건강", "검증용 건강"));
        list.add(entry(LocalDate.of(2026, 9, 8), 59500, "세금", "검증용 세금"));
        return list;
    }

    private static ExpenseEntryPayload entry(LocalDate date, long amount, String category, String title) {
        return new ExpenseEntryPayload(date, title, "fixture-private-memo", BigDecimal.valueOf(amount), category, null, null);
    }
}
