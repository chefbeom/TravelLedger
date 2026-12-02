package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.*;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.SourceRow;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Window;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.*;
import java.util.regex.Pattern;

import static com.playdata.calen.ledger.domain.policy.LedgerWorkbookCellValues.*;

/** The Korean monthly household template has two independent expense tables beside summaries. */
public final class MonthlyLedgerWorkbookPolicy {
    private static final Pattern MONTH = Pattern.compile("(0?[1-9]|1[0-2])\\s*월");
    private static final Pattern COMPACT_DAY = Pattern.compile("([0-9]{4})-([0-9]{2})([0-9]{2})");
    private static final Pattern DASHED_DAY = Pattern.compile("([0-9]{4})-+([0-9]{1,2})-+([0-9]{1,2})");
    private static final Set<String> SUMMARY_SHEETS = Set.of("연간현금흐름", "그래프");
    private static final Set<String> SECTIONS = Set.of("고정지출", "고정저축", "고정대출", "비정기저축");
    private static final Set<String> TOTALS = Set.of("합계", "소계", "총계", "총합계", "월합계", "지출합계");
    private static final String IMPORT_NOTE = "월별 장부의 지출표만 읽었습니다. 같은 표의 날짜 공란은 앞선 날짜를 따르고, 근거가 없는 날짜·금액·내용은 확인이 필요합니다.";
    private MonthlyLedgerWorkbookPolicy() {}

    private record Block(int start, boolean secondary) {
        int dateColumn() { return start + 1; }
        int titleColumn() { return start + 2; }
        int amountColumn() { return start + 3; }
        int paymentColumn() { return start + 4; }
        int categoryColumn() { return start + 5; }
        int otherCategoryColumn() { return start + 6; }
    }

    public static Map<String, Extraction> readKnownSheets(List<Window> windows) {
        Map<String, List<SourceRow>> bySheet = new LinkedHashMap<>();
        Set<String> manual = new HashSet<>();
        for (var window : windows) {
            if (window.manual()) manual.add(window.sheetName());
            bySheet.computeIfAbsent(window.sheetName(), key -> new ArrayList<>()).addAll(window.rows());
        }
        Map<String, Extraction> results = new LinkedHashMap<>();
        for (var sheet : bySheet.entrySet()) {
            if (manual.contains(sheet.getKey())) continue;
            var month = MONTH.matcher(sheet.getKey().strip());
            if (!month.matches()) continue;
            var rows = sheet.getValue();
            var blocks = blocks(rows);
            if (!blocks.isEmpty()) results.put(sheet.getKey(), read(rows, blocks, Integer.parseInt(month.group(1))));
        }
        // Only classify these overview tabs as part of a positively identified
        // template, and never suppress a sheet with a separate transaction header.
        if (!results.isEmpty()) for (var sheet : bySheet.entrySet()) {
            if (SUMMARY_SHEETS.contains(sheet.getKey().strip()) && !manual.contains(sheet.getKey())
                    && sheet.getValue().stream().noneMatch(LedgerWorkbookLayoutPolicy::header)) {
                results.put(sheet.getKey(), new Extraction(List.of(), List.of("연간현금흐름·그래프는 집계 시트로 보고 거래에서 제외했습니다."),
                        sheet.getValue().stream().map(row -> new ExcludedRow(row.reference().sourceId(), "NON_TRANSACTION")).toList()));
            }
        }
        return results;
    }

    private static List<Block> blocks(List<SourceRow> rows) {
        var header = rows.stream().filter(row -> row.rowNumber() == 3).findFirst().orElse(null);
        if (header == null || !"소득".equals(label(header.cell(1))) || !"소비성지출".equals(label(header.cell(5)))) return List.of();
        var primary = new Block(11, false);
        var secondary = new Block(18, true);
        if (!matches(header, primary) || rows.stream().anyMatch(row -> row.cells().size() > 24)) return List.of();
        if (matches(header, secondary)) return List.of(primary, secondary);
        return rows.stream().noneMatch(row -> row.cells().size() >= secondary.start()) ? List.of(primary) : List.of();
    }

    private static boolean matches(SourceRow header, Block block) {
        return Set.of("no", "번호").contains(label(header.cell(block.start())))
                && "거래일".equals(label(header.cell(block.dateColumn())))
                && "지출내용".equals(label(header.cell(block.titleColumn())))
                && Set.of("지출금액", "지출금액원").contains(label(header.cell(block.amountColumn())))
                && "지출방법".equals(label(header.cell(block.paymentColumn())))
                && "소비분류".equals(label(header.cell(block.categoryColumn())))
                && Set.of("", "비소비분류").contains(label(header.cell(block.otherCategoryColumn())));
    }

    private static Extraction read(List<SourceRow> rows, List<Block> blocks, int month) {
        List<Draft> entries = new ArrayList<>();
        for (var block : blocks) readBlock(rows, block, month, entries);
        var occupied = new HashSet<String>();
        var candidates = entries.stream().sorted(Comparator.comparingInt((Draft row) -> row.source.rowNumber())
                        .thenComparingInt(row -> row.block.amountColumn())).map(Draft::candidate).toList();
        candidates.forEach(row -> occupied.add(row.sourceId()));
        var exclusions = rows.stream().filter(row -> !occupied.contains(row.reference().sourceId()))
                .map(row -> new ExcludedRow(row.reference().sourceId(), row.rowNumber() == 3 ? "HEADER" : "NON_TRANSACTION")).toList();
        return new Extraction(candidates, List.of(IMPORT_NOTE,
                "상세 설명의 이어지는 줄은 메모에 보존했습니다. 엑셀의 결제수단·분류는 선택하여 등록할 때 그대로 적용됩니다."), exclusions);
    }

    private static void readBlock(List<SourceRow> rows, Block block, int month, List<Draft> entries) {
        LocalDate currentDate = null;
        Draft previous = null;
        for (var row : rows) {
            if (row.rowNumber() <= 3) continue;
            String day = row.cell(block.dateColumn()).strip(), title = row.cell(block.titleColumn()).strip();
            String rawAmount = row.cell(block.amountColumn()).strip();
            String payment = row.cell(block.paymentColumn()).strip(), category = row.cell(block.categoryColumn()).strip();
            String alternate = row.cell(block.otherCategoryColumn()).strip();
            var amount = won(rawAmount);
            boolean hasAmount = amount == null ? !blank(rawAmount) : amount.signum() != 0;
            if ((SECTIONS.contains(label(day)) && title.isEmpty() && !hasAmount)
                    || (TOTALS.contains(label(title)) && blank(day) && payment.isEmpty())) {
                currentDate = null;
                previous = null;
                continue;
            }
            String explicitDate = blank(day) ? row.mergedDates().getOrDefault(block.dateColumn(), "") : day;
            LocalDate parsed = explicitDate.isEmpty() ? null : monthlyDate(explicitDate, month);
            if (!explicitDate.isEmpty()) currentDate = parsed; // An invalid explicit date must not inherit the previous day's date.
            boolean hasDetails = !title.isEmpty() || !payment.isEmpty() || !category.isEmpty() || !alternate.isEmpty();
            if (!hasAmount && !hasDetails) {
                previous = null; // A date-only row is an anchor, not a transaction.
                continue;
            }
            if (!hasAmount && blank(rawAmount) && explicitDate.isEmpty() && !title.isEmpty() && previous != null
                    && previous.lastRow + 1 == row.rowNumber() && !previous.title.isEmpty()
                    && payment.isEmpty() && category.isEmpty() && alternate.isEmpty()) {
                previous.details.add(title);
                previous.lastRow = row.rowNumber();
                continue;
            }
            var issues = new ArrayList<String>();
            var details = new ArrayList<String>();
            if (!explicitDate.isEmpty() && parsed == null) {
                issues.add("원본 거래일 형식 확인 필요");
                details.add("원본 거래일: " + explicitDate);
            }
            if (hasAmount && amount == null) {
                issues.add("원본 금액 형식 확인 필요");
                details.add("원본 금액: " + rawAmount);
            }
            if (amount != null && amount.signum() < 0) {
                issues.add("음수 금액의 환불·수입 구분 확인 필요");
                details.add("원본 금액: " + rawAmount);
            }
            if (!category.isEmpty() && !alternate.isEmpty() && !category.equals(alternate)) details.add("비소비분류: " + alternate);
            previous = new Draft(row, block, currentDate, explicitDate.isEmpty() ? null : time(explicitDate), title,
                    amount != null && amount.signum() != 0 ? amount.abs() : null, payment, category.isEmpty() ? alternate : category, details, issues);
            entries.add(previous);
        }
    }

    private static boolean blank(String value) { return value.isBlank() || Set.of("-", "–", "—").contains(value.strip()); }

    private static LocalDate monthlyDate(String value, int month) {
        var parsed = date(value);
        if (parsed != null) return parsed;
        var compact = COMPACT_DAY.matcher(value);
        var dashed = DASHED_DAY.matcher(value);
        var match = compact.matches() ? compact : dashed.matches() ? dashed : null;
        if (match == null || Integer.parseInt(match.group(2)) != month) return null;
        // Repair missing or repeated separators only; never substitute digits or invent the first day of a month.
        return date(match.group(1) + "-" + match.group(2) + "-" + match.group(3));
    }

    private static final class Draft {
        final SourceRow source;
        final Block block;
        final LocalDate date;
        final LocalTime time;
        final String title, payment, category;
        final BigDecimal amount;
        final List<String> details, issues;
        int lastRow;

        Draft(SourceRow source, Block block, LocalDate date, LocalTime time, String title, BigDecimal amount,
                String payment, String category, List<String> details, List<String> issues) {
            this.source = source; this.block = block; this.date = date; this.time = time; this.title = title;
            this.amount = amount; this.payment = payment; this.category = category; this.details = details; this.issues = issues;
            this.lastRow = source.rowNumber();
        }

        Candidate candidate() {
            // Keep the primary table's old row-based key so an already imported
            // transaction from the same file is not imported twice.
            Integer column = block.secondary() ? block.amountColumn() : null;
            return new Candidate(source.reference().sourceId(), "", -1, date == null ? "" : date.toString(), time == null ? "" : time.toString(),
                    title, String.join("\n", details), amount == null ? null : new Amount(amount, null), "EXPENSE", payment, category, "",
                    List.copyOf(issues), column, true);
        }
    }
}
