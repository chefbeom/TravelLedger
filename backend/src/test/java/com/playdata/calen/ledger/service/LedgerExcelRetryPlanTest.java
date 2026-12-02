package com.playdata.calen.ledger.service;

import static org.assertj.core.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.ledger.adapter.out.serialization.JacksonPreparedLedgerWorkbookAdapter;
import com.playdata.calen.ledger.adapter.support.LedgerWorkbookPreviewMapper;
import com.playdata.calen.ledger.application.service.AnalyzeLedgerWorkbookService;
import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.SheetCoverage;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Direction;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Table;
import com.playdata.calen.ledger.dto.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

class LedgerExcelRetryPlanTest {
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
    private final String input = """
            {"fileName":"book.xlsx","sheetName":"2월","includedRows":3,"skippedRows":0,
             "knownChoices":{"paymentMethods":[],"categoryDetailsByGroup":{},"paymentMethodsPayload":[],"categoriesPayload":[]},
             "sourceReferencesById":{"header":{"sourceId":"header","sheetName":"2월","rowNumber":1},
              "due":{"sourceId":"due","sheetName":"2월","rowNumber":2},"note":{"sourceId":"note","sheetName":"2월","rowNumber":3}},
             "sourceReferencesByLocation":{},
             "payload":{"contractVersion":3,"sourceFingerprint":"same-bytes","sheets":[{"sheetName":"2월","rows":[
              {"sourceId":"header","rowNumber":1,"cells":["거래일","적요","금액"]},
              {"sourceId":"due","rowNumber":2,"cells":["2026-02-03","샘플 구매","12990.05"]},
              {"sourceId":"note","rowNumber":3,"cells":["비거래 메모"]}]}]}}
            """;

    @Test void manualRepairReadsTheOriginalCellsWithoutAnyProviderAndPreservesOtherSheets() throws Exception {
        var correction = new LedgerExcelRetryCorrection(new Table(2, 2, 1, 0, 2, 3, 0, 0, 0, Direction.EXPENSE, 0, 0, 0, 0), List.of(3));
        var prepared = LedgerExcelRetryPlan.attach(mapper, input, previous(), correction);
        var useCase = new AnalyzeLedgerWorkbookService(new JacksonPreparedLedgerWorkbookAdapter(mapper),
                payload -> { throw new AssertionError("Manual correction must not call a provider"); });
        var result = LedgerExcelRetryPlan.finish(mapper, prepared, LedgerWorkbookPreviewMapper.response(useCase.analyze(prepared)));
        assertThat(result.rows()).extracting(LedgerExcelPreviewRowResponse::title).containsExactly("유지할 거래", "샘플 구매");
        assertThat(result.rows().get(1).amount()).isEqualByComparingTo("12990.05");
        assertThat(result.sheetCoverage()).containsExactly(new SheetCoverage("1월", 1, 1, List.of(), List.of()),
                new SheetCoverage("2월", 3, 1, List.of(1, 3), List.of()));
    }

    @Test void refusesChangedWorkbookOrAnAttemptToExcludeAlreadyProcessedRows() {
        assertThatThrownBy(() -> LedgerExcelRetryPlan.attach(mapper, input.replace("same-bytes", "changed"), previous()))
                .hasMessageContaining("같은 원본 파일");
        assertThatThrownBy(() -> LedgerExcelRetryPlan.attach(mapper, input, previous(), new LedgerExcelRetryCorrection(null, List.of(1))))
                .hasMessageContaining("미처리 원본 행");
    }

    @Test void providerRetryKeepsOriginalCoverageAccountingAndOnlyRequestsWindowsWithMissingRows() throws Exception {
        var prepared = LedgerExcelRetryPlan.attach(mapper, input, previous());
        var workbook = new JacksonPreparedLedgerWorkbookAdapter(mapper).read(prepared);
        assertThat(workbook.sourcesById()).containsOnlyKeys("due", "note");
        assertThat(workbook.layoutWindows()).singleElement().satisfies(window -> {
            assertThat(window.manual()).isFalse();
            assertThat(window.providerPayload()).doesNotContain("유지할 거래", "same-bytes", "12990.05");
        });
    }

    private static LedgerExcelPreviewResponse previous() {
        var existing = new LedgerExcelPreviewRowResponse(1, "1월", 1, LocalDate.of(2026, 1, 1), null, "유지할 거래", "",
                BigDecimal.TEN, EntryType.EXPENSE, "", "", "", true, List.of());
        return new LedgerExcelPreviewResponse("book.xlsx", "1월, 2월", null, 1, 1, 0, List.of(), List.of(existing),
                List.of(new SheetCoverage("1월", 1, 1, List.of(), List.of()), new SheetCoverage("2월", 3, 0, List.of(1), List.of(2, 3))), "same-bytes");
    }
}
