package com.playdata.calen.ledger.domain.model;

import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.SourceReference;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** The provider identifies columns and row ranges, but never supplies transaction values. */
public final class LedgerWorkbookLayout {
    private LedgerWorkbookLayout() {}

    public enum Direction { TYPE_COLUMN, SPLIT_COLUMNS, NEGATIVE_EXPENSE, NEGATIVE_INCOME, EXPENSE, INCOME }

    /** All rows and columns use Excel's one-based coordinates; column zero means unmapped. */
    public record Table(int firstDataRow, int lastDataRow, int dateColumn, int timeColumn, int titleColumn,
            int amountColumn, int expenseColumn, int incomeColumn, int typeColumn, Direction direction,
            int paymentColumn, int groupColumn, int detailColumn, int memoColumn) {
        public Table intersect(int first, int last) {
            int start = Math.max(firstDataRow, first), end = Math.min(lastDataRow, last);
            return start > end ? null : new Table(start, end, dateColumn, timeColumn, titleColumn, amountColumn, expenseColumn,
                    incomeColumn, typeColumn, direction, paymentColumn, groupColumn, detailColumn, memoColumn);
        }
    }

    public record SourceRow(SourceReference reference, List<String> cells, Map<Integer, String> mergedDates) {
        public String cell(int column) { return column > 0 && column <= cells.size() ? cells.get(column - 1) : ""; }
        public int rowNumber() { return reference.rowNumber(); }
    }

    public record Window(String sheetName, int width, List<SourceRow> rows, String providerPayload,
            boolean manual, Table manualTable, Set<Integer> manualExclusions, SourceRow previousHeader) {
        public Window(String sheetName, int width, List<SourceRow> rows, String providerPayload) {
            this(sheetName, width, rows, providerPayload, false, null, Set.of(), null);
        }
        public Window(String sheetName, int width, List<SourceRow> rows, String providerPayload, SourceRow previousHeader) {
            this(sheetName, width, rows, providerPayload, false, null, Set.of(), previousHeader);
        }
        public int firstRow() { return rows.get(0).rowNumber(); }
        public int lastRow() { return rows.get(rows.size() - 1).rowNumber(); }
    }
}
