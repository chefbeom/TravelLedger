package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.*;
import java.time.*;
import java.time.temporal.*;
import java.util.function.Supplier;

/** Calendar arithmetic with a lazily supplied server-local date; no application clock or DTO dependency. */
public final class LedgerAnalysisCalendarPolicy {
    private static final long MAX_CUSTOM_RANGE_DAYS = 366;
    public static AnalysisPlan resolvePlan(Draft request, Supplier<LocalDate> today) {
        LedgerAiAnalysisMode mode = request.mode();
        if (mode == null) {
            throw new BadRequestException("AI \uBD84\uC11D \uB370\uC774\uD130\uB97C JSON\uC73C\uB85C \uC800\uC7A5\uD558\uC9C0 \uBABB\uD588\uC2B5\uB2C8\uB2E4.");
        }
        LocalDate anchor = request.anchorDate() == null ? today.get() : request.anchorDate();
        if (mode == LedgerAiAnalysisMode.COMPARISON) {
            LedgerAiComparisonPreset preset = request.comparisonPreset() == null
                    ? LedgerAiComparisonPreset.CURRENT_MONTH_VS_PREVIOUS_MONTH
                    : request.comparisonPreset();
            ComparisonRanges ranges = resolveComparisonRanges(preset, anchor, request);
            return new AnalysisPlan(mode, ranges.periodType(), preset, ranges.primary(), ranges.comparison());
        }
        LedgerAiAnalysisPeriod periodType = request.periodType() == null ? LedgerAiAnalysisPeriod.MONTH : request.periodType();
        return new AnalysisPlan(mode, periodType, null, resolvePeriodRange(periodType, anchor, request.from(), request.to()), null);
    }

    public static DateRange resolvePeriodRange(LedgerAiAnalysisPeriod periodType, LocalDate anchor, LocalDate customFrom, LocalDate customTo) {
        return switch (periodType) {
            case DAY -> new DateRange(anchor, anchor);
            case WEEK -> {
                LocalDate start = anchor.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
                yield new DateRange(start, start.plusDays(6));
            }
            case MONTH -> {
                YearMonth month = YearMonth.from(anchor);
                yield new DateRange(month.atDay(1), month.atEndOfMonth());
            }
            case QUARTER -> {
                int firstMonth = (((anchor.getMonthValue() - 1) / 3) * 3) + 1;
                LocalDate start = LocalDate.of(anchor.getYear(), firstMonth, 1);
                yield new DateRange(start, start.plusMonths(3).minusDays(1));
            }
            case HALF_YEAR -> {
                int firstMonth = anchor.getMonthValue() <= 6 ? 1 : 7;
                LocalDate start = LocalDate.of(anchor.getYear(), firstMonth, 1);
                yield new DateRange(start, start.plusMonths(6).minusDays(1));
            }
            case YEAR -> new DateRange(anchor.withDayOfYear(1), anchor.withDayOfYear(anchor.lengthOfYear()));
            case CUSTOM -> validateCustomRange(customFrom, customTo, "custom analysis period");
        };
    }

    public static ComparisonRanges resolveComparisonRanges(LedgerAiComparisonPreset preset, LocalDate anchor, Draft request) {
        return switch (preset) {
            case PREVIOUS_PERIOD -> {
                LedgerAiAnalysisPeriod type = request.periodType() == null ? LedgerAiAnalysisPeriod.MONTH : request.periodType();
                DateRange primary = resolvePeriodRange(type, anchor, request.from(), request.to());
                LocalDate priorEnd = primary.from().minusDays(1);
                DateRange prior = type == LedgerAiAnalysisPeriod.CUSTOM
                        ? new DateRange(priorEnd.minusDays(ChronoUnit.DAYS.between(primary.from(), primary.to())), priorEnd)
                        : resolvePeriodRange(type, priorEnd, null, null);
                yield new ComparisonRanges(type, primary, prior);
            }
            case PREVIOUS_WEEK, WEEKLY_DIGEST -> {
                LocalDate thisWeekStart = anchor.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
                LocalDate primaryStart = thisWeekStart.minusWeeks(1);
                DateRange primary = new DateRange(primaryStart, primaryStart.plusDays(6));
                DateRange comparison = new DateRange(primaryStart.minusWeeks(1), primaryStart.minusDays(1));
                yield new ComparisonRanges(LedgerAiAnalysisPeriod.WEEK, primary, comparison);
            }
            case CURRENT_MONTH_VS_PREVIOUS_MONTH -> {
                YearMonth month = YearMonth.from(anchor);
                YearMonth previous = month.minusMonths(1);
                yield new ComparisonRanges(
                        LedgerAiAnalysisPeriod.MONTH,
                        new DateRange(month.atDay(1), month.atEndOfMonth()),
                        new DateRange(previous.atDay(1), previous.atEndOfMonth())
                );
            }
            case MONTH_VS_PREVIOUS_3_MONTHS -> {
                YearMonth month = YearMonth.from(anchor);
                YearMonth previousStart = month.minusMonths(3);
                YearMonth previousEnd = month.minusMonths(1);
                yield new ComparisonRanges(
                        LedgerAiAnalysisPeriod.MONTH,
                        new DateRange(month.atDay(1), month.atEndOfMonth()),
                        new DateRange(previousStart.atDay(1), previousEnd.atEndOfMonth())
                );
            }
            case YEAR_VS_PREVIOUS_YEAR -> {
                LocalDate currentStart = anchor.withDayOfYear(1);
                LocalDate currentEnd = anchor.withDayOfYear(anchor.lengthOfYear());
                LocalDate previous = anchor.minusYears(1);
                yield new ComparisonRanges(
                        LedgerAiAnalysisPeriod.YEAR,
                        new DateRange(currentStart, currentEnd),
                        new DateRange(previous.withDayOfYear(1), previous.withDayOfYear(previous.lengthOfYear()))
                );
            }
            case CUSTOM -> new ComparisonRanges(
                    request.periodType() == null ? LedgerAiAnalysisPeriod.CUSTOM : request.periodType(),
                    validateCustomRange(request.from(), request.to(), "primary comparison period"),
                    validateCustomRange(request.compareFrom(), request.compareTo(), "comparison period")
            );
        };
    }

    public static DateRange summaryComparison(LedgerAiAnalysisPeriod type, DateRange selected, DateRange effective) {
        boolean complete = selected.to().equals(effective.to());
        if (type == LedgerAiAnalysisPeriod.YEAR) {
            var priorStart = effective.from().minusYears(1);
            return new DateRange(priorStart, complete ? priorStart.plusYears(1).minusDays(1) : effective.to().minusYears(1));
        }
        if (type == LedgerAiAnalysisPeriod.MONTH) {
            var month = YearMonth.from(effective.from()).minusMonths(1);
            var end = complete ? month.atEndOfMonth() : month.atDay(Math.min(month.lengthOfMonth(), effective.to().getDayOfMonth()));
            return new DateRange(month.atDay(1), end);
        }
        long days = ChronoUnit.DAYS.between(effective.from(), effective.to()) + 1;
        return new DateRange(effective.from().minusDays(days), effective.from().minusDays(1));
    }

    public static DateRange validateCustomRange(LocalDate from, LocalDate to, String label) {
        if (from == null || to == null) {
            throw new BadRequestException(label + " must be within 1 year.");
        }
        if (from.isAfter(to)) {
            throw new BadRequestException(label + " must be within 1 year.");
        }
        long days = ChronoUnit.DAYS.between(from, to) + 1;
        if (days > MAX_CUSTOM_RANGE_DAYS) {
            throw new BadRequestException(label + " must be within 1 year.");
        }
        return new DateRange(from, to);
    }

    public static ComparisonUnit comparisonUnitFor(LedgerAiAnalysisPeriod periodType) {
        return switch (periodType) {
            case WEEK -> ComparisonUnit.WEEK;
            case YEAR -> ComparisonUnit.YEAR;
            case QUARTER -> ComparisonUnit.QUARTER;
            default -> ComparisonUnit.MONTH;
        };
    }

    public static int comparisonPeriodsFor(LedgerAiAnalysisPeriod periodType) {
        return switch (periodType) {
            case WEEK -> 8;
            case YEAR -> 5;
            case QUARTER -> 8;
            default -> 6;
        };
    }

}
