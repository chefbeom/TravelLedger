package com.playdata.calen.ledger.adapter.out.serialization;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.ExtractionBatch;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** Keeps every eligible row in exactly one request. Context rows cannot be returned as transactions. */
final class WorkbookExtractionBatcher {
    private static final int MAX_BATCH_ROWS = 32;
    private static final int MAX_BATCH_ROW_TEXT = 16_000;
    private static final int MAX_CONTEXT_TEXT = 2_200;

    private WorkbookExtractionBatcher() {}

    static List<ExtractionBatch> batches(ObjectNode payload) {
        List<ExtractionBatch> batches = new ArrayList<>();
        ObjectNode common = payload.objectNode();
        payload.properties().forEach(field -> {
            if (!Set.of("sheets", "hiddenSheetCount").contains(field.getKey())) common.set(field.getKey(), field.getValue());
        });
        for (JsonNode sheet : payload.path("sheets")) {
            JsonNode sheetRows = sheet.path("rows");
            List<JsonNode> context = firstRows(sheetRows);
            for (int start = 0; start < sheetRows.size();) {
                ObjectNode request = common.deepCopy();
                ObjectNode part = request.putArray("sheets").addObject().put("sheetName", sheet.path("sheetName").asText());
                if (start > 0 && !context.isEmpty()) part.putArray("contextRows").addAll(context);
                ArrayNode rows = part.putArray("rows");
                Set<String> ids = new LinkedHashSet<>();
                int chars = 0;
                while (start < sheetRows.size() && rows.size() < MAX_BATCH_ROWS) {
                    JsonNode row = sheetRows.get(start);
                    int length = row.toString().length();
                    if (!rows.isEmpty() && chars + length > MAX_BATCH_ROW_TEXT) break;
                    rows.add(row);
                    ids.add(row.path("sourceId").asText());
                    chars += length;
                    start++;
                }
                batches.add(new ExtractionBatch(request.toString(), Set.copyOf(ids)));
            }
        }
        return List.copyOf(batches);
    }

    private static List<JsonNode> firstRows(JsonNode rows) {
        List<JsonNode> context = new ArrayList<>();
        int chars = 0;
        for (int i = 0; i < Math.min(rows.size(), 4); i++) {
            JsonNode cells = rows.get(i).path("cells");
            chars += cells.toString().length();
            if (chars > MAX_CONTEXT_TEXT) break;
            context.add(cells);
        }
        return context;
    }
}
