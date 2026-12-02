package com.playdata.calen.ledger.adapter.out.serialization;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.ledger.adapter.support.PreparedLedgerWorkbookFormat.WorkbookPayload;
import com.playdata.calen.ledger.application.port.out.PreparedLedgerWorkbookPort;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.*;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Table;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Window;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.StreamSupport;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class JacksonPreparedLedgerWorkbookAdapter implements PreparedLedgerWorkbookPort {
    private final ObjectMapper json;
    @Override public Workbook read(String preparedInput) {
        try {
            var input = json.readValue(preparedInput,WorkbookPayload.class);
            var payload = input.payload();
            boolean batched = payload.path("contractVersion").asInt() == 2;
            boolean layout = payload.path("contractVersion").asInt() == 3;
            var layoutWindows = layout ? WorkbookLayoutSampler.windows(payload, input.sourceReferencesById()) : List.<Window>of();
            var sources = input.sourceReferencesById();
            if (layout && payload.path("retryRows").isObject()) {
                var targets = payload.path("retryRows");
                sources = sources.entrySet().stream().filter(entry -> {
                    var source = entry.getValue();
                    return StreamSupport.stream(targets.path(source.sheetName()).spliterator(), false).anyMatch(row -> row.asInt() == source.rowNumber());
                }).collect(Collectors.toUnmodifiableMap(Map.Entry::getKey, Map.Entry::getValue));
                var wanted = sources.keySet();
                layoutWindows = layoutWindows.stream().filter(window -> window.rows().stream().anyMatch(row -> wanted.contains(row.reference().sourceId()))).toList();
                if (layoutWindows.isEmpty()) throw new BadRequestException("원본 파일에서 다시 분석할 행을 찾을 수 없습니다.");
            }
            if (layout && payload.path("manualCorrection").isObject()) {
                var correction = payload.path("manualCorrection");
                Table table = correction.path("table").isObject() ? json.treeToValue(correction.path("table"), Table.class) : null;
                Set<Integer> excluded = StreamSupport.stream(correction.path("excludedRows").spliterator(), false)
                        .map(node -> node.asInt()).collect(Collectors.toUnmodifiableSet());
                layoutWindows = layoutWindows.stream().map(window -> new Window(window.sheetName(), window.width(), window.rows(), null, true,
                        table == null ? null : table.intersect(window.firstRow(), window.lastRow()), excluded, window.previousHeader())).toList();
            }
            return new Workbook(input.fileName(),input.sheetName(),input.knownChoices() == null ? null : new Choices(input.knownChoices().paymentMethods(),input.knownChoices().categoryDetailsByGroup()),
                    sources,input.sourceReferencesByLocation(),batched || layout ? null : json.writeValueAsString(payload),
                    batched ? WorkbookExtractionBatcher.batches(payload) : List.of(),
                    batched || layout ? StreamSupport.stream(payload.path("sheets").spliterator(), false).map(sheet -> sheet.path("sheetName").asText()).toList() : List.of(),
                    payload.path("hiddenSheetCount").asInt(), layoutWindows);
        } catch (JsonProcessingException failure) { throw new BadRequestException("Excel 분석 입력을 복구할 수 없습니다."); }
    }
}
