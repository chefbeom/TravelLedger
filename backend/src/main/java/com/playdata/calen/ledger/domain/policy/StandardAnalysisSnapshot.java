package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.LedgerAiAnalysisLevel;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.Dataset;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DateRange;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.regex.Pattern;

/** Deterministic report numbers derived from the complete prepared dataset, never model text. */
public final class StandardAnalysisSnapshot {
    private static final Pattern TENTATIVE_GENERAL_CLAIM = Pattern.compile(
            "추정|가능성이|것으로\s*보|것\s*같|원인(?:입니다|이다)|때문(?:입니다|이다)");
    private StandardAnalysisSnapshot() {}

    public record Metrics(BigDecimal totalExpense, long expenseCount, BigDecimal dailyAverage) {}
    public record Category(String label, BigDecimal amount, BigDecimal sharePercent) {}
    public record Trend(LocalDate date, BigDecimal amount) {}
    public record Highlights(Trend busiestDay, Category largestExpense, LocalDate largestExpenseDate) {
        public Highlights(Trend busiestDay, Category largestExpense) { this(busiestDay, largestExpense, null); }
    }
    public record Evidence(String id, String label, BigDecimal amount, long count, BigDecimal sharePercent) {}
    public record Comparison(BigDecimal totalExpense, long expenseCount, BigDecimal dailyAverage, BigDecimal deltaPercent, String basis) {}
    public record Snapshot(Metrics metrics, Comparison comparison, List<Category> categories, List<Trend> trend, List<Evidence> evidence,
            String analysisLevel, Highlights highlights, LedgerDeepAnalysisPolicy.Context deepContext) {}
    public record Finding(String kind, List<String> evidenceIds, String interpretation, String nextAction,
            String horizon) {
        public Finding(String kind, List<String> evidenceIds, String interpretation, String nextAction) {
            this(kind, evidenceIds, interpretation, nextAction, null);
        }
    }
    public record Validation(String quality, List<Finding> findings) {}
    public record StandardReport(int schemaVersion, String analysisLevel, String quality, String qualityReason,
            LocalDate asOfDate, Instant capturedAt, DateRange selectedPeriod, DateRange effectivePeriod,
            DateRange comparisonPeriod, Metrics metrics, Comparison comparison, List<Category> categories,
            List<Trend> trend, List<Evidence> evidence, List<Finding> findings,
            Highlights highlights, LedgerDeepAnalysisPolicy.Context deepContext,
            LedgerStandardBriefPolicy.Brief standardBrief, LedgerDeepEvidencePolicy.Appendix transactionAppendix,
            LedgerSummaryInsightPolicy.Change summaryChange) {
        public StandardReport(int schemaVersion, String analysisLevel, String quality, String qualityReason,
                LocalDate asOfDate, Instant capturedAt, DateRange selectedPeriod, DateRange effectivePeriod,
                DateRange comparisonPeriod, Metrics metrics, Comparison comparison, List<Category> categories,
                List<Trend> trend, List<Evidence> evidence, List<Finding> findings,
                Highlights highlights, LedgerDeepAnalysisPolicy.Context deepContext) {
            this(schemaVersion, analysisLevel, quality, qualityReason, asOfDate, capturedAt, selectedPeriod,
                    effectivePeriod, comparisonPeriod, metrics, comparison, categories, trend, evidence, findings,
                    highlights, deepContext, null, null, null);
        }
        public StandardReport(int schemaVersion, String analysisLevel, String quality, String qualityReason,
                LocalDate asOfDate, Instant capturedAt, DateRange selectedPeriod, DateRange effectivePeriod,
                DateRange comparisonPeriod, Metrics metrics, Comparison comparison, List<Category> categories,
                List<Trend> trend, List<Evidence> evidence, List<Finding> findings) {
            this(schemaVersion, analysisLevel, quality, qualityReason, asOfDate, capturedAt, selectedPeriod,
                    effectivePeriod, comparisonPeriod, metrics, comparison, categories, trend, evidence, findings, null, null);
        }
    }

    public static Snapshot build(Dataset data, DateRange primary, DateRange comparison) {
        return build(data, primary, comparison, LedgerAiAnalysisLevel.STANDARD);
    }

    public static Snapshot build(Dataset data, DateRange primary, DateRange comparison, LedgerAiAnalysisLevel level) {
        boolean summary = level == LedgerAiAnalysisLevel.SUMMARY;
        var entries = data.expenseEntries() == null ? List.<com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload>of() : data.expenseEntries();
        BigDecimal total = entries.stream().map(e -> zero(e.amount())).reduce(BigDecimal.ZERO, BigDecimal::add);
        long days = days(primary);
        var metrics = new Metrics(total, entries.size(), average(total, days));
        Map<String, BigDecimal> categories = new TreeMap<>();
        Map<String, Long> categoryCounts = new HashMap<>();
        Map<String, BigDecimal> recurringAmounts = new TreeMap<>();
        Map<String, Long> recurringCounts = new HashMap<>();
        Map<LocalDate, BigDecimal> trend = new TreeMap<>();
        if (!summary) {
            for (LocalDate day = primary.from(); !day.isAfter(primary.to()); day = day.plusDays(1)) trend.put(day, BigDecimal.ZERO);
        }
        Category largest = null;
        LocalDate largestDate = null;
        for (var e : entries) {
            String label = categoryLabel(e.categoryGroupName());
            categories.merge(label, zero(e.amount()), BigDecimal::add);
            categoryCounts.merge(label, 1L, Long::sum);
            if (summary && (largest == null || zero(e.amount()).compareTo(largest.amount()) > 0)) {
                largest = new Category(label, zero(e.amount()), percent(zero(e.amount()), total));
                largestDate = e.entryDate();
            }
            if (!summary && e.title() != null && !e.title().isBlank()) {
                String key = e.title().trim();
                recurringAmounts.merge(key, zero(e.amount()), BigDecimal::add);
                recurringCounts.merge(key, 1L, Long::sum);
            }
            if (e.entryDate() != null) trend.merge(e.entryDate(), zero(e.amount()), BigDecimal::add);
        }
        List<Category> categoryList = categories.entrySet().stream().map(e -> new Category(e.getKey(), e.getValue(), percent(e.getValue(), total))).toList();
        List<Category> displayedCategories = summary ? topCategories(categoryList, total) : categoryList;
        List<Trend> trendList = trend.entrySet().stream().map(e -> new Trend(e.getKey(), e.getValue())).toList();
        List<Evidence> evidence = new ArrayList<>();
        evidence.add(new Evidence("total", "총 지출", total, entries.size(), null));
        int categoryIndex = 0;
        for (var c : displayedCategories) {
            boolean remainder = summary && categoryIndex == 5;
            long count = remainder ? entries.size() - displayedCategories.subList(0, 5).stream()
                    .mapToLong(item -> categoryCounts.get(item.label())).sum() : categoryCounts.get(c.label());
            evidence.add(new Evidence("category-" + (++categoryIndex), c.label(), c.amount(), count, c.sharePercent()));
        }
        Comparison compared = null;
        if (comparison != null && data.comparisonExpenseEntries() != null) {
            var previous = data.comparisonExpenseEntries();
            BigDecimal amount = previous.stream().map(e -> zero(e.amount())).reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal avg = average(amount, days(comparison));
            boolean daily = days != days(comparison);
            BigDecimal base = daily ? amount.multiply(BigDecimal.valueOf(days)) : amount;
            BigDecimal current = daily ? total.multiply(BigDecimal.valueOf(days(comparison))) : total;
            BigDecimal delta = previous.isEmpty() || base.signum() == 0 ? null : current.subtract(base).multiply(BigDecimal.valueOf(100)).divide(base, 2, RoundingMode.HALF_UP);
            compared = new Comparison(amount, previous.size(), avg, delta, daily ? "DAILY_AVERAGE" : "TOTAL");
            evidence.add(new Evidence("comparison-total", "비교 기간 지출", amount, previous.size(), null));
            Map<String, BigDecimal> previousCategories = new HashMap<>();
            Map<String, Long> previousCategoryCounts = new HashMap<>();
            for (var e : summary ? List.<com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload>of() : previous) {
                String label = e.categoryGroupName() == null || e.categoryGroupName().isBlank() ? "미분류" : e.categoryGroupName();
                previousCategories.merge(label, zero(e.amount()), BigDecimal::add);
                previousCategoryCounts.merge(label, 1L, Long::sum);
            }
            int index = 0;
            int comparisonIndex = 0;
            for (var category : !summary && days == days(comparison) ? categoryList : List.<Category>of()) {
                BigDecimal before = previousCategories.getOrDefault(category.label(), BigDecimal.ZERO);
                BigDecimal change = category.amount().subtract(before);
                evidence.add(new Evidence("comparison-category-" + (++comparisonIndex), category.label(), before, previousCategoryCounts.getOrDefault(category.label(), 0L), null));
                if (change.signum() > 0) evidence.add(new Evidence("growth-" + (++index), category.label(), change, categoryCounts.get(category.label()), null));
            }
        }
        int recurringIndex = 0;
        var repeated = recurringAmounts.entrySet().stream().filter(item -> recurringCounts.get(item.getKey()) > 1);
        if (level == LedgerAiAnalysisLevel.STANDARD) {
            repeated = repeated.sorted(Comparator.<Map.Entry<String, BigDecimal>>comparingLong(e -> recurringCounts.get(e.getKey())).reversed()
                    .thenComparing(Map.Entry.<String, BigDecimal>comparingByValue().reversed()).thenComparing(Map.Entry::getKey));
        }
        for (var item : repeated.limit(20).toList()) {
            long count = recurringCounts.get(item.getKey());
            evidence.add(new Evidence("recurring-" + (++recurringIndex), item.getKey(), item.getValue(), count, null));
        }
        Highlights highlights = null;
        if (summary && largest != null) {
            Trend peak = trendList.stream().max(Comparator.comparing(Trend::amount)).orElse(null);
            highlights = new Highlights(peak, largest, largestDate);
            evidence.add(new Evidence("largest-expense", "최대 단건 지출 · " + largest.label(), largest.amount(), 1, largest.sharePercent()));
            if (peak != null) evidence.add(new Evidence("peak-day", "지출이 가장 큰 날 · " + peak.date(), peak.amount(),
                    entries.stream().filter(e -> peak.date().equals(e.entryDate())).count(), null));
        }
        return new Snapshot(metrics, compared, displayedCategories, summary ? List.of() : trendList, List.copyOf(evidence),
                level == LedgerAiAnalysisLevel.STANDARD ? null : level.name(), highlights, null);
    }

    private static List<Category> topCategories(List<Category> categories, BigDecimal total) {
        var ranked = categories.stream().sorted(Comparator.comparing(Category::amount).reversed().thenComparing(Category::label)).toList();
        if (ranked.size() <= 5) return ranked;
        var top = new ArrayList<>(ranked.subList(0, 5));
        var rest = total.subtract(top.stream().map(Category::amount).reduce(BigDecimal.ZERO, BigDecimal::add));
        top.add(new Category("나머지 분류 합계", rest, percent(rest, total)));
        return List.copyOf(top);
    }

    private static String categoryLabel(String value) { return value == null || value.isBlank() ? "미분류" : value; }

    /** Reject ungrounded or numeric prose: model-generated numbers are not authoritative. */
    public static Validation validate(List<Finding> findings, List<Evidence> evidence) {
        return validate(findings, evidence, LedgerAiAnalysisLevel.STANDARD);
    }

    public static Validation validate(List<Finding> findings, List<Evidence> evidence, LedgerAiAnalysisLevel level) {
        if (findings == null || findings.isEmpty()) return new Validation("STATS_ONLY", List.of());
        Set<String> ids = new HashSet<>();
        evidence.forEach(e -> ids.add(e.id()));
        List<Finding> valid = findings.stream().filter(Objects::nonNull).filter(f -> f.kind() != null && Set.of("FACT", "INFERENCE", "RECOMMENDATION").contains(f.kind()))
                .filter(f -> f.evidenceIds() != null && !f.evidenceIds().isEmpty() && f.evidenceIds().stream().allMatch(ids::contains))
                .filter(f -> f.interpretation() != null && !f.interpretation().isBlank() && f.interpretation().length() <= 1000)
                .filter(f -> !f.interpretation().matches("(?s).*[0-9０-９].*") && (f.nextAction() == null || (f.nextAction().length() <= 1000 && !f.nextAction().matches("(?s).*[0-9０-９].*"))))
                .map(f -> new Finding(level == LedgerAiAnalysisLevel.STANDARD && "FACT".equals(f.kind())
                        && TENTATIVE_GENERAL_CLAIM.matcher(f.interpretation()).find() ? "INFERENCE" : f.kind(),
                        List.copyOf(f.evidenceIds()), f.interpretation(), f.nextAction(),
                        level == LedgerAiAnalysisLevel.DEEP && f.horizon() != null && Set.of("SHORT", "MEDIUM", "LONG").contains(f.horizon())
                                ? f.horizon() : null)).toList();
        var presented = valid;
        if (level == LedgerAiAnalysisLevel.STANDARD) {
            var balanced = new LinkedHashSet<Finding>();
            for (var kind : List.of("FACT", "INFERENCE", "RECOMMENDATION")) {
                valid.stream().filter(f -> kind.equals(f.kind())).findFirst().ifPresent(balanced::add);
            }
            balanced.addAll(valid);
            presented = List.copyOf(balanced);
        }
        return new Validation(valid.isEmpty() ? "STATS_ONLY" : valid.size() == findings.size() ? "AI_COMPLETE" : "AI_PARTIAL",
                presented.stream().limit(level.findingLimit()).toList());
    }
    private static long days(DateRange range) { return Math.max(1, ChronoUnit.DAYS.between(range.from(), range.to()) + 1); }
    private static BigDecimal zero(BigDecimal amount) { return amount == null ? BigDecimal.ZERO : amount; }
    private static BigDecimal average(BigDecimal value, long days) { return value.divide(BigDecimal.valueOf(days), 2, RoundingMode.HALF_UP); }
    private static BigDecimal percent(BigDecimal value, BigDecimal total) { return total.signum() == 0 ? BigDecimal.ZERO : value.multiply(BigDecimal.valueOf(100)).divide(total, 2, RoundingMode.HALF_UP); }
}
