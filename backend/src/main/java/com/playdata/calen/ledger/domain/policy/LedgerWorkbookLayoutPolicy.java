package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.*;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.*;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static com.playdata.calen.ledger.domain.policy.LedgerWorkbookCellValues.*;

public final class LedgerWorkbookLayoutPolicy {
    private static final Set<String> DATES = Set.of("날짜", "일자", "거래일", "거래일자", "거래일시", "승인일", "승인일시", "date", "transactiondate", "datetime");
    private static final Set<String> TITLES = Set.of("제목", "내용", "거래내용", "상세내역", "항목", "적요", "가맹점", "거래처", "description", "title", "merchant", "details");
    private static final Set<String> MONEY = Set.of("금액", "거래금액", "사용금액", "결제금액", "승인금액", "합계금액", "입출금액", "amount", "transactionamount");
    private static final Set<String> CREDIT = Set.of("수입", "수입금액", "입금", "입금액", "입금금액", "income", "credit", "deposit", "creditamount");
    private static final Set<String> DEBIT = Set.of("지출", "지출금액", "출금", "출금액", "출금금액", "expense", "debit", "withdrawal", "debitamount");
    private static final Set<String> BALANCE = Set.of("잔액", "거래후잔액", "잔액원", "balance", "runningbalance", "closingbalance");
    private static final Set<String> TOTALS = Set.of("합계", "소계", "총합계", "월계", "누계", "입금합계", "출금합계", "지출합계", "수입합계", "이월", "전월이월", "total", "subtotal", "grandtotal", "openingbalance", "closingbalance");
    private static final Set<String> HEADINGS = Set.of("거래내역", "거래명세", "거래명세서", "입출금내역", "계좌거래내역", "이용내역", "가계부", "transactions", "statement", "transactionhistory");
    private LedgerWorkbookLayoutPolicy() {}

    public static boolean header(SourceRow row) {
        var labels = row.cells().stream().map(LedgerWorkbookCellValues::label).toList();
        return labels.stream().anyMatch(DATES::contains) && labels.stream().anyMatch(TITLES::contains)
                && labels.stream().anyMatch(value -> MONEY.contains(value) || CREDIT.contains(value) || DEBIT.contains(value));
    }

    public static boolean isHeaderLabel(String value) {
        var key = label(value);
        return DATES.contains(key) || TITLES.contains(key) || MONEY.contains(key) || CREDIT.contains(key) || DEBIT.contains(key)
                || BALANCE.contains(key) || HEADINGS.contains(key) || TOTALS.contains(key)
                || Set.of("시간", "시각", "time", "유형", "구분", "type", "결제수단", "payment", "메모", "memo", "분류", "category", "대분류", "소분류").contains(key);
    }

    public static Extraction read(Window window, List<Table> proposal) {
        var tables = proposal.stream().filter(table -> valid(window, table))
                .sorted(Comparator.comparingInt(Table::firstDataRow)).toList();
        var notes = new ArrayList<String>();
        if (tables.size() != proposal.size()) notes.add(window.manual() ? "지정한 열이나 행 범위가 원본 표와 맞지 않습니다. 원본에서 다시 확인해 주세요."
                : "셀 또는 행 범위를 확인할 수 없는 AI 표 구조를 적용하지 않았습니다.");
        var candidates = new ArrayList<Candidate>();
        var excluded = new ArrayList<ExcludedRow>();
        for (var row : window.rows()) {
            if (header(row)) {
                excluded.add(new ExcludedRow(row.reference().sourceId(), "HEADER"));
                continue;
            }
            if (summary(row) || heading(row)) {
                excluded.add(new ExcludedRow(row.reference().sourceId(), "NON_TRANSACTION"));
                continue;
            }
            // Overlapping proposals are ambiguous. Leave those rows unprocessed, never read a row twice.
            Table mapping = null;
            for (var table : tables) {
                if (row.rowNumber() < table.firstDataRow() || row.rowNumber() > table.lastDataRow()) continue;
                if (mapping != null) { mapping = null; break; }
                mapping = table;
            }
            if (mapping != null) candidates.add(candidate(row, mapping));
        }
        return new Extraction(candidates, notes, excluded);
    }

    private static boolean valid(Window window, Table t) {
        if (t == null || t.direction() == null || t.firstDataRow() < window.firstRow() || t.lastDataRow() > window.lastRow()
                || t.lastDataRow() < t.firstDataRow() || t.dateColumn() < 1 || t.titleColumn() < 1) return false;
        if (t.direction() == Direction.SPLIT_COLUMNS) {
            if (t.expenseColumn() < 1 || t.incomeColumn() < 1 || t.amountColumn() != 0 || t.typeColumn() != 0) return false;
        } else if (t.amountColumn() < 1 || t.expenseColumn() != 0 || t.incomeColumn() != 0
                || (t.direction() == Direction.TYPE_COLUMN ? t.typeColumn() < 1 : t.typeColumn() != 0)) return false;
        var occupied = new HashSet<Integer>();
        for (int column : new int[]{t.dateColumn(), t.timeColumn() == t.dateColumn() ? 0 : t.timeColumn(), t.titleColumn(),
                t.amountColumn(), t.expenseColumn(), t.incomeColumn(), t.typeColumn(), t.paymentColumn(), t.groupColumn(), t.detailColumn(), t.memoColumn()}) {
            if (column < 0 || column > window.width() || (column > 0 && !occupied.add(column))) return false;
        }
        SourceRow closestHeader = window.previousHeader();
        for (var row : window.rows()) {
            if (row.rowNumber() > t.firstDataRow()) break;
            if (header(row)) closestHeader = row;
        }
        if (closestHeader != null) {
            String amount = label(closestHeader.cell(t.amountColumn()));
            String expense = label(closestHeader.cell(t.expenseColumn()));
            String income = label(closestHeader.cell(t.incomeColumn()));
            if (BALANCE.contains(amount) || BALANCE.contains(expense) || BALANCE.contains(income)
                    || CREDIT.contains(expense) || DEBIT.contains(income)) return false;
            if (!window.manual()) {
                if (!DATES.contains(label(closestHeader.cell(t.dateColumn()))) || !TITLES.contains(label(closestHeader.cell(t.titleColumn())))) return false;
                if (t.direction() == Direction.SPLIT_COLUMNS) {
                    if (!DEBIT.contains(expense) || !CREDIT.contains(income)) return false;
                } else {
                    var labels = closestHeader.cells().stream().map(LedgerWorkbookCellValues::label).toList();
                    if ((!MONEY.contains(amount) && !CREDIT.contains(amount) && !DEBIT.contains(amount))
                            || (labels.stream().anyMatch(DEBIT::contains) && labels.stream().anyMatch(CREDIT::contains))
                            || (CREDIT.contains(amount) && t.direction() == Direction.EXPENSE)
                            || (DEBIT.contains(amount) && t.direction() == Direction.INCOME)) return false;
                }
            }
        }
        return true;
    }

    private static boolean summary(SourceRow row) {
        var first = row.cells().stream().filter(value -> !value.isBlank()).findFirst().orElse("");
        return TOTALS.contains(label(first)) && row.mergedDates().isEmpty() && row.cells().stream().noneMatch(value -> date(value) != null);
    }

    private static boolean heading(SourceRow row) {
        var text = row.cells().stream().filter(value -> !value.isBlank()).limit(2).toList();
        return text.size() == 1 && HEADINGS.contains(label(text.get(0)));
    }

    private static Candidate candidate(SourceRow row, Table t) {
        var issues = new ArrayList<String>();
        var dateText = row.cell(t.dateColumn());
        if (dateText.isBlank()) dateText = row.mergedDates().getOrDefault(t.dateColumn(), "");
        var day = date(dateText);
        var timeText = t.timeColumn() == 0 ? dateText : row.cell(t.timeColumn());
        var clock = time(timeText);
        if (t.timeColumn() != 0 && t.timeColumn() != t.dateColumn() && !timeText.isBlank() && clock == null) issues.add("원본 시각 확인 필요");
        EntryType direction = null;
        BigDecimal amount = null;
        if (t.direction() == Direction.SPLIT_COLUMNS) {
            var outText = row.cell(t.expenseColumn()); var inText = row.cell(t.incomeColumn());
            var out = won(outText); var in = won(inText);
            if ((!emptyAmount(outText) && out == null) || (!emptyAmount(inText) && in == null)) {
                issues.add("원본 입금·출금 금액을 확인해 주세요.");
            } else if (nonzero(out) && nonzero(in)) {
                issues.add("같은 행에 입금과 출금이 모두 있어 어느 금액인지 확인이 필요합니다.");
            } else if (nonzero(out)) { amount = out.abs(); direction = EntryType.EXPENSE; }
            else if (nonzero(in)) { amount = in.abs(); direction = EntryType.INCOME; }
        } else {
            var signed = won(row.cell(t.amountColumn()));
            if (nonzero(signed)) amount = signed.abs();
            direction = switch (t.direction()) {
                case TYPE_COLUMN -> entryType(row.cell(t.typeColumn()));
                case NEGATIVE_EXPENSE -> nonzero(signed) ? (signed.signum() < 0 ? EntryType.EXPENSE : EntryType.INCOME) : null;
                case NEGATIVE_INCOME -> nonzero(signed) ? (signed.signum() < 0 ? EntryType.INCOME : EntryType.EXPENSE) : null;
                case EXPENSE -> EntryType.EXPENSE;
                case INCOME -> EntryType.INCOME;
                default -> null;
            };
            if (signed != null && signed.signum() < 0 && (t.direction() == Direction.EXPENSE || t.direction() == Direction.INCOME))
                issues.add("음수 금액의 수입·지출 구분을 원본에서 확인해 주세요.");
        }
        return new Candidate(row.reference().sourceId(), "", -1, day == null ? "" : day.toString(), clock == null ? "" : clock.toString(),
                row.cell(t.titleColumn()), row.cell(t.memoColumn()), amount == null ? null : new Amount(amount, null), direction == null ? "" : direction.name(),
                row.cell(t.paymentColumn()), row.cell(t.groupColumn()), row.cell(t.detailColumn()), List.copyOf(issues));
    }

    private static boolean emptyAmount(String value) { return value.isBlank() || value.equals("-") || value.equals("—"); }
    private static boolean nonzero(BigDecimal amount) { return amount != null && amount.signum() != 0; }
}
