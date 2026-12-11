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
import com.playdata.calen.ledger.domain.policy.LedgerAnalysisCalendarPolicy;
import com.playdata.calen.ledger.domain.policy.LedgerDeepEvidencePolicy;
import com.playdata.calen.ledger.domain.policy.StandardAnalysisSnapshot.Finding;
import com.playdata.calen.ledger.dto.LedgerAiAnalysisResponse;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;

class LedgerAnnualReportTiersTest {
    private static final LocalDate START = LocalDate.of(2026, 1, 1), END = LocalDate.of(2026, 12, 10);
    private static final DateRange EFFECTIVE = new DateRange(START, END);
    private static final DateRange SELECTED = new DateRange(START, START.plusYears(1).minusDays(1));

    @Test void allTiersBalanceAndOnlyDeepPersistsExactSupportingRows() throws Exception {
        var mapper = new ObjectMapper().findAndRegisterModules().disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        var sanitizer = new LedgerAiAnalysisTextSanitizer();
        var formats = new LedgerAnalysisFormats(new LedgerAiAnalysisProperties(), new LedgerAiAnalysisPayloadBuilder(sanitizer),
                new LedgerAiAnalysisJsonCodec(mapper), sanitizer, new LedgerAiAnalysisReportMerger(sanitizer));
        var current = LedgerGeneralReportIntegrationTest.entries().stream().map(row -> new ExpenseEntryPayload(
                row.entryDate(), row.title(), row.memo(), row.amount(), row.categoryGroupName(),
                "취미".equals(row.categoryGroupName()) ? (row.title().contains("구독") ? "구독" : "공연·전시") : row.categoryDetailName(),
                "미분류".equals(row.categoryGroupName()) ? null : "검증용 카드")).toList();
        List<ExpenseEntryPayload> previous = new ArrayList<>();
        for (int month = 1; month <= 12; month++) {
            var day = LocalDate.of(2025, month, 4);
            previous.add(new ExpenseEntryPayload(day, "검증용 전년 문화 지출 " + month, "fixture-unshared-memo",
                    new BigDecimal("150000.25"), "취미", "문화", "검증용 카드"));
            previous.add(new ExpenseEntryPayload(day.plusDays(2), "검증용 전년 식사 " + month, null,
                    BigDecimal.valueOf(47000), "식비", "외식", "검증용 카드"));
            if (month < 12) previous.add(new ExpenseEntryPayload(day.plusDays(9), "검증용 전년 교통 " + month, null,
                    BigDecimal.valueOf(26000), "교통비", null, null));
        }
        var prior = LedgerAnalysisCalendarPolicy.summaryComparison(LedgerAiAnalysisPeriod.YEAR, SELECTED, EFFECTIVE);
        assertThat(prior).isEqualTo(new DateRange(START.minusYears(1), END.minusYears(1)));
        var exactTotal = current.stream().map(ExpenseEntryPayload::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        var earlierMonths = previous.stream().map(row -> new DailySpend(row.entryDate(), row.amount(), 1, row.categoryGroupName())).toList();
        var results = mapper.createObjectNode();
        for (var level : LedgerAiAnalysisLevel.values()) {
            var plan = new AnalysisPlan(LedgerAiAnalysisMode.PERIOD, LedgerAiAnalysisPeriod.YEAR, null, EFFECTIVE,
                    level == LedgerAiAnalysisLevel.SUMMARY ? prior : null, null,
                    new ManualScope(level.name(), END, "MATCH_ELAPSED", SELECTED, null));
            var facts = new Dataset(null, List.of(), List.of(), List.of(), current, List.of(), null, List.of(), List.of(),
                    level == LedgerAiAnalysisLevel.SUMMARY ? previous : List.of(), Instant.parse("2026-12-10T12:00:00Z"),
                    level == LedgerAiAnalysisLevel.DEEP ? earlierMonths : List.of(), null, level == LedgerAiAnalysisLevel.DEEP ? previous : null);
            String request = mapper.writeValueAsString(formats.prepare(plan, facts).request());
            assertThat(request).doesNotContain("summaryChange", "transactionAppendix", "검증용 전년 문화 지출", "검증용 큰 지출", "fixture-unshared-memo", "검증용 카드");
            var findings = switch (level) {
                case SUMMARY -> List.of(new Finding("RECOMMENDATION", List.of("total"), "큰 거래부터 확인할 수 있습니다.", "취미 지출을 금액순으로 열어 반복 결제인지 확인하세요."));
                case STANDARD -> List.of(new Finding("INFERENCE", List.of("recurring-1", "recurring-2"),
                        "교통 충전과 구독 후보 모두 반복 기록이지만 성격은 다릅니다. 충전은 사용량에 따라 달라질 수 있어 정기 결제와 따로 계획하는 편이 좋습니다.", ""));
                case DEEP -> List.of(new Finding("INFERENCE", List.of("annual-driver-1"),
                        "상위 결제가 공연·전시에 몰렸다면 연간 증가분을 평소 구독비 상승으로 해석하기 어렵습니다. 같은 결제처가 여러 달에 반복됐는지 거래 명세와 대조해야 합니다.", ""));
            };
            var remote = new Result(true, null, null, null, null, null, null, null, null, null, null, null, null, null, null, findings);
            var saved = formats.serializeResult(formats.response(7L, plan, facts, remote));
            var report = mapper.readValue(saved, LedgerAiAnalysisResponse.class).standardReport();
            assertThat(report.metrics().totalExpense()).isEqualByComparingTo(exactTotal);
            assertThat(report.metrics().expenseCount()).isEqualTo(current.size());
            if (level == LedgerAiAnalysisLevel.DEEP) {
                var periods = report.transactionAppendix().periods();
                assertThat(periods.get(0).rows()).hasSize(current.size());
                assertThat(periods.get(1).rows()).hasSize(previous.size());
                assertThat(periods.get(0).total()).isEqualByComparingTo(exactTotal);
                var review = report.deepContext().annualReview();
                assertThat(sum(periods.get(0), "annual-yoy")).isEqualByComparingTo(review.year().current());
                assertThat(sum(periods.get(1), "annual-yoy")).isEqualByComparingTo(review.year().previous());
                assertThat(sum(periods.get(0), "annual-focus")).isEqualByComparingTo(review.focus().topThreeAmount());
                for (var quarter : review.quarters()) {
                    if (quarter.comparison().change() == null) continue;
                    String key = "annual-quarter-" + quarter.number();
                    assertThat(sum(periods.get(0), key).subtract(sum(periods.get(1), key))).isEqualByComparingTo(quarter.comparison().change());
                }
                for (int i = 0; i < review.drivers().size(); i++) {
                    String key = "annual-driver-" + (i + 1);
                    assertThat(sum(periods.get(0), key).subtract(sum(periods.get(1), key))).isEqualByComparingTo(review.drivers().get(i).change());
                }
                assertThat(saved).contains("검증용 큰 지출", "검증용 카드").doesNotContain("fixture-unshared-memo", "fixture-private-memo");
            } else {
                assertThat(report.transactionAppendix()).isNull();
                assertThat(saved).doesNotContain("검증용 전년 문화 지출", "검증용 큰 지출");
            }
            if (level == LedgerAiAnalysisLevel.SUMMARY) {
                assertThat(report.highlights().largestExpenseDate()).isEqualTo(LocalDate.of(2026, 6, 7));
                var change = report.summaryChange();
                assertThat(change.driverLabel()).isEqualTo("취미");
                assertThat(change.driverChange()).isEqualByComparingTo("2349497");
                assertThat(change.countEffect()).isEqualByComparingTo("2195716.77");
                assertThat(change.countEffect().add(change.amountEffect()))
                        .isEqualByComparingTo(exactTotal.subtract(report.comparison().totalExpense()));
            } else {
                assertThat(report.summaryChange()).isNull();
            }
            var json = (ObjectNode) mapper.readTree(saved);
            ((ObjectNode) json.path("standardReport")).put("qualityReason", "검증용 합성 거래 및 예시 해석 · 실제 사용자 거래나 AI 호출 결과가 아닙니다.");
            results.set(level.name(), json);
        }
        String path = System.getenv("CALEN_TEST_REPORT_TIERS_FIXTURE");
        if (path != null && !path.isBlank()) mapper.writeValue(new java.io.File(path), results);
    }

    private BigDecimal sum(LedgerDeepEvidencePolicy.Period period, String evidenceId) {
        return period.rows().stream().filter(row -> row.evidenceIds().contains(evidenceId))
                .map(LedgerDeepEvidencePolicy.Row::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    @Test void simpleComparisonUsesPreviousCalendarMonthOrYearWithoutInvalidLeapDates() {
        var yearStart = LocalDate.of(2024, 1, 1);
        assertThat(LedgerAnalysisCalendarPolicy.summaryComparison(LedgerAiAnalysisPeriod.YEAR,
                new DateRange(yearStart, yearStart.plusYears(1).minusDays(1)),
                new DateRange(yearStart, LocalDate.of(2024, 2, 29))))
                .isEqualTo(new DateRange(LocalDate.of(2023, 1, 1), LocalDate.of(2023, 2, 28)));
        var march = LocalDate.of(2026, 3, 1);
        assertThat(LedgerAnalysisCalendarPolicy.summaryComparison(LedgerAiAnalysisPeriod.MONTH,
                new DateRange(march, march.plusMonths(1).minusDays(1)), new DateRange(march, march.plusDays(9))))
                .isEqualTo(new DateRange(LocalDate.of(2026, 2, 1), LocalDate.of(2026, 2, 10)));
    }
}
