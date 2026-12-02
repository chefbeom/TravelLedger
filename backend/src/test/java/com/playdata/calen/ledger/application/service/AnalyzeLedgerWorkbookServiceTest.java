package com.playdata.calen.ledger.application.service;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.ledger.application.port.out.*;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.*;
import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.Test;

class AnalyzeLedgerWorkbookServiceTest {
    private final PreparedLedgerWorkbookPort inputs = mock(PreparedLedgerWorkbookPort.class);
    private final LedgerWorkbookExtractionPort remote = mock(LedgerWorkbookExtractionPort.class);
    private final AnalyzeLedgerWorkbookService service = new AnalyzeLedgerWorkbookService(inputs,remote);
    @Test void onlyProviderIndependentValuesCrossThePortAndTheResultRemainsAPreview() {
        var source = new SourceReference("source","Sheet",7);
        when(inputs.read("persisted JSON")).thenReturn(new Workbook("book.xlsx","Sheet",new Choices(Set.of(),Map.of()),Map.of("source",source),Map.of(),"workbook payload"));
        when(remote.extract("workbook payload")).thenReturn(new Extraction(List.of(new Candidate("source","forged",99,"2026-10-16","","Title","memo",new Amount(BigDecimal.TEN,null),"EXPENSE","","","",List.of())),List.of()));
        var result = service.analyze("persisted JSON");
        assertThat(result.rows().get(0).sourceRowNumber()).isEqualTo(7); assertThat(result.readyRowCount()).isEqualTo(1);
        var order = inOrder(inputs,remote); order.verify(inputs).read("persisted JSON"); order.verify(remote).extract("workbook payload");
        verifyNoMoreInteractions(inputs,remote);
    }
    @Test void corruptPersistedInputStopsBeforeCallingTheProvider() {
        when(inputs.read("bad")).thenThrow(new BadRequestException("bad input"));
        assertThatThrownBy(() -> service.analyze("bad")).hasMessage("bad input"); verifyNoInteractions(remote);
    }

    @Test void reportsEverySheetAndDoesNotTrustRowsCitedByTheWrongBatch() {
        when(remote.forWorkbook()).thenReturn(remote);
        var sources = Map.of("a1", new SourceReference("a1", "First", 1), "a2", new SourceReference("a2", "First", 2),
                "b7", new SourceReference("b7", "Second", 7), "c3", new SourceReference("c3", "Third", 3));
        when(inputs.read("new input")).thenReturn(new Workbook("book.xlsx", "First, Second, Third", new Choices(Set.of(), Map.of()),
                sources, Map.of(), null, List.of(new ExtractionBatch("first", Set.of("a1", "a2")),
                        new ExtractionBatch("second", Set.of("b7")), new ExtractionBatch("third", Set.of("c3"))),
                List.of("First", "Second", "Third", "Empty"), 1));
        when(remote.extract("first")).thenReturn(new Extraction(List.of(candidate("a2"), candidate("b7")), List.of(),
                List.of(new ExcludedRow("a1", "HEADER"))));
        when(remote.extract("second")).thenThrow(new BadRequestException("AI stopped"));

        var preview = service.analyze("new input");
        assertThat(preview.rows()).extracting(PreviewRow::sourceSheetName).containsExactly("First");
        assertThat(preview.sheetCoverage()).containsExactly(
                new SheetCoverage("First", 2, 1, List.of(1), List.of()),
                new SheetCoverage("Second", 1, 0, List.of(), List.of(7)),
                new SheetCoverage("Third", 1, 0, List.of(), List.of(3)),
                new SheetCoverage("Empty", 0, 0, List.of(), List.of()));
        assertThat(preview.notes()).anyMatch(note -> note.contains("중간에 멈췄습니다"));
        verify(remote, never()).extract("third");
    }

    private static Candidate candidate(String id) {
        return new Candidate(id, "", -1, "2026-10-16", "", "Title", "", new Amount(BigDecimal.TEN, null), "EXPENSE", "", "", "", List.of());
    }

    @Test void cancelsBeforeSendingTheNextSheetWhenTheOwnerJobIsNoLongerActive() {
        when(remote.forWorkbook()).thenReturn(remote);
        var sources = Map.of("a", new SourceReference("a", "First", 4), "b", new SourceReference("b", "Second", 6));
        when(inputs.read("new input")).thenReturn(new Workbook("book.xlsx", "First, Second", new Choices(Set.of(), Map.of()),
                sources, Map.of(), null, List.of(new ExtractionBatch("first", Set.of("a")), new ExtractionBatch("second", Set.of("b"))),
                List.of("First", "Second"), 0));
        var active = new java.util.concurrent.atomic.AtomicBoolean(true);
        when(remote.extract("first")).thenAnswer(call -> {
            active.set(false);
            return new Extraction(List.of(candidate("a")), List.of());
        });
        assertThatThrownBy(() -> service.analyze("new input", active::get)).isInstanceOf(java.util.concurrent.CancellationException.class);
        verify(remote, never()).extract("second");
    }
}
