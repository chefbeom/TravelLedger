package com.playdata.calen.ledger.adapter.out.serialization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.SourceReference;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.*;
import com.playdata.calen.ledger.domain.policy.LedgerWorkbookCellValues;
import com.playdata.calen.ledger.domain.policy.LedgerWorkbookLayoutPolicy;
import java.util.*;

/** Only layout hints leave the application. The full worksheet stays in the job input. */
final class WorkbookLayoutSampler {
    private static final int WINDOW_ROWS = 96;
    private static final int MAX_WINDOWS = 64;
    private WorkbookLayoutSampler() {}

    static List<Window> windows(ObjectNode payload, Map<String, SourceReference> references) {
        var result = new ArrayList<Window>();
        for (var sheet : payload.path("sheets")) {
            var rows = readRows(sheet, references);
            if (rows.isEmpty()) continue;
            int width = rows.stream().mapToInt(row -> row.cells().size()).max().orElseThrow();
            SourceRow priorHeader = null;
            for (int start = 0; start < rows.size();) {
                SourceRow header = priorHeader;
                int end = start;
                for (; end < Math.min(rows.size(), start + WINDOW_ROWS); end++) {
                    var row = rows.get(end);
                    if (!LedgerWorkbookLayoutPolicy.header(row)) continue;
                    if (header != null && end > start && !labels(row).equals(labels(header))) break;
                    header = row;
                }
                var group = rows.subList(start, end);
                ObjectNode request = payload.objectNode().put("contractVersion", 3).put("task", "ledger_excel_layout")
                        .put("firstRow", group.get(0).rowNumber()).put("lastRow", group.get(group.size() - 1).rowNumber())
                        .put("maxColumn", width);
                if (priorHeader != null && !LedgerWorkbookLayoutPolicy.header(group.get(0))) {
                    sample(request.putObject("previousHeader"), priorHeader);
                }
                var samples = request.putArray("samples");
                var indexes = new TreeSet<Integer>();
                for (int i = 0; i < Math.min(8, group.size()); i++) indexes.add(i);
                for (int i = Math.max(0, group.size() - 4); i < group.size(); i++) indexes.add(i);
                for (int i = 1; i < 8; i++) indexes.add((group.size() - 1) * i / 8);
                // Include the first header inside the window even after a long title or metadata block.
                for (int i = 0; i < group.size(); i++) if (LedgerWorkbookLayoutPolicy.header(group.get(i))) { indexes.add(i); break; }
                for (int i : indexes) sample(samples.addObject(), group.get(i));

                if (result.size() >= MAX_WINDOWS) throw new BadRequestException("형식이 다른 표가 너무 많습니다. 분석할 시트를 줄이거나 파일을 나눠 주세요.");
                result.add(new Window(sheet.path("sheetName").asText(), width, List.copyOf(group), request.toString(), priorHeader));
                priorHeader = header;
                start = end;
            }
        }
        return List.copyOf(result);
    }

    private static List<SourceRow> readRows(JsonNode sheet, Map<String, SourceReference> references) {
        var rows = new ArrayList<SourceRow>();
        var merges = sheet.path("dateMerges");
        for (var row : sheet.path("rows")) {
            var ref = references.get(row.path("sourceId").asText());
            if (ref == null) throw new BadRequestException("엑셀 원본 행을 확인할 수 없습니다.");
            var values = new ArrayList<String>();
            for (var cell : row.path("cells")) values.add(cell.asText());
            var dates = new HashMap<Integer, String>();
            for (var merge : merges) {
                if (ref.rowNumber() > merge.path("firstRow").asInt() && ref.rowNumber() <= merge.path("lastRow").asInt()) {
                    dates.putIfAbsent(merge.path("column").asInt(), merge.path("value").asText());
                }
            }
            rows.add(new SourceRow(ref, List.copyOf(values), Map.copyOf(dates)));
        }
        return rows;
    }

    private static List<String> labels(SourceRow row) { return row.cells().stream().map(LedgerWorkbookCellValues::label).toList(); }

    private static void sample(ObjectNode sample, SourceRow row) {
        boolean labels = LedgerWorkbookLayoutPolicy.header(row) || possiblyHeader(row.cells());
        sample.put("row", row.rowNumber());
        var shapes = sample.putArray("cells");
        for (var value : row.cells()) {
            var amount = LedgerWorkbookCellValues.won(value);
            if (value.isBlank()) shapes.add("");
            else if (LedgerWorkbookLayoutPolicy.isHeaderLabel(value)) shapes.add(value);
            else if (LedgerWorkbookCellValues.date(value) != null) shapes.add(LedgerWorkbookCellValues.time(value) != null ? "<DATE_TIME>" : "<DATE>");
            else if (LedgerWorkbookCellValues.time(value) != null) shapes.add("<TIME>");
            else if (amount != null)
                shapes.add(amount.signum() < 0 ? "<NEGATIVE_MONEY>" : amount.signum() > 0 ? "<POSITIVE_MONEY>" : "<ZERO>");
            else if (labels && value.length() <= 40 && value.matches("[\\p{L}\\p{Zs}()/._-]+")) shapes.add(value);
            else shapes.add("<TEXT>");
        }
    }

    private static boolean possiblyHeader(List<String> cells) {
        // Only allow unknown labels to accompany recognized column labels, not arbitrary transaction text.
        if (cells.stream().filter(LedgerWorkbookLayoutPolicy::isHeaderLabel).count() < 2) return false;
        return cells.stream().noneMatch(text -> LedgerWorkbookCellValues.date(text) != null || LedgerWorkbookCellValues.won(text) != null);
    }
}
