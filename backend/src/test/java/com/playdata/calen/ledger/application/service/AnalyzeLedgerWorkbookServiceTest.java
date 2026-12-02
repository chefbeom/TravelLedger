package com.playdata.calen.ledger.application.service;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.ledger.application.port.out.*;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.*;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.*;
import java.math.BigDecimal;
import java.time.LocalDate;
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

    @Test void providerFailuresDoNotSkipLaterSheetsWithKnownColumnsOrHideIncompleteTransactions() {
        when(remote.forWorkbook()).thenReturn(remote);
        when(remote.extract("unclear")).thenThrow(new BadRequestException("AI stopped"));
        var template = List.of(
                sourceRow("3월", 3, "번호", "날짜", "내용", "금액(원)", "구분"),
                sourceRow("3월", 4, "1", "2024-03-10", "정상 지출", "1234.50", "지출"),
                sourceRow("3월", 5, "2", "", "", "0", "지출"),
                sourceRow("3월", 6, "3", "", "내용은 있으나 금액이 없음", "0", "지출"),
                sourceRow("3월", 7, "4", "", "", "890", ""));
        var unknown1 = List.of(sourceRow("1월", 3, "2024-01-10", "내역", "1500"));
        var unknown2 = List.of(sourceRow("2월", 4, "2024-02-11", "내역", "2900"));
        var templateContinuation = List.of(sourceRow("3월", 120, "115", "2024-03-15", "표본에 없는 수입", "6170", "수입"));
        var sources = new LinkedHashMap<String, SourceReference>();
        List.of(unknown1, unknown2, template, templateContinuation).forEach(rows -> rows.forEach(row -> sources.put(row.reference().sourceId(), row.reference())));
        when(inputs.read("monthly")).thenReturn(new Workbook("monthly.xlsx", "1월, 2월, 3월", new Choices(Set.of(), Map.of()),
                sources, Map.of(), null, List.of(), List.of("1월", "2월", "3월"), 0, List.of(
                new Window("1월", 3, unknown1, "unclear"), new Window("2월", 3, unknown2, "unclear"),
                new Window("3월", 5, template, "unused"), new Window("3월", 5, templateContinuation, "unused", template.get(0)))));

        var result = service.analyze("monthly");

        assertThat(result.readyRowCount()).isEqualTo(2);
        assertThat(result.rows()).extracting(PreviewRow::sourceRowNumber).containsExactly(4, 6, 7, 120);
        assertThat(result.rows().get(1).ready()).isFalse();
        assertThat(result.rows().get(2).amount()).isEqualByComparingTo("890");
        assertThat(result.rows().get(2).title()).isEmpty();
        assertThat(result.rows().get(2).entryType()).isNull();
        assertThat(result.sheetCoverage()).containsExactly(new SheetCoverage("1월", 1, 0, List.of(), List.of(3)),
                new SheetCoverage("2월", 1, 0, List.of(), List.of(4)), new SheetCoverage("3월", 6, 4, List.of(3, 5), List.of()));
        verify(remote, times(2)).extract("unclear");
        verify(remote, never()).extract("unused");
    }

    @Test void readsParallelMonthlyTablesIndependentlyWithoutSendingWorkbookDataToAi() {
        var header = sourceRow("1월", 3, "소득", "", "", "", "소비성지출", "", "", "", "", "",
                "No.", "거래일", "지출내용", "지출금액", "지출방법", "소비분류", "비소비분류",
                "No.", "거래일", "지출내용", "지출금액", "지출방법", "소비분류", "비소비분류");
        var first = monthlyRow(4, "2023-0127", "식료품", "10000", "생활비 카드", "식료품", "장보기",
                "2023-01-29", "공과금", "15000.25");
        var continuation = monthlyRow(5, "", "추가 품목 설명", "", "", "", "", "", "", "");
        var numbered = monthlyRow(6, "", "", "0", "", "", "", "", "", "");
        var carry = monthlyRow(101, "", "같은 날 지출", "1000", "", "", "", "", "다른 표의 같은 날", "2000");
        var section = monthlyRow(102, "20233-01-15", "날짜 오타", "3000", "", "", "", "고정 저축", "", "");
        var missing = monthlyRow(103, "", "앞선 날짜가 불명확", "4000", "", "", "", "", "새 구역 첫 거래", "5000");
        var total = monthlyRow(104, "", "합계", "18000", "", "", "", "", "합계", "22000.25");
        var summary = sourceRow("연간현금흐름", 2, "누계", "40000");
        var firstRows = List.of(header, first, continuation, numbered);
        var laterRows = List.of(carry, section, missing, total);
        var sources = new LinkedHashMap<String, SourceReference>();
        List.of(firstRows, laterRows, List.of(summary)).forEach(rows -> rows.forEach(row -> sources.put(row.reference().sourceId(), row.reference())));
        when(inputs.read("two tables")).thenReturn(new Workbook("monthly.xlsx", "1월, 연간현금흐름", new Choices(Set.of(), Map.of()),
                sources, Map.of(), null, List.of(), List.of("1월", "연간현금흐름"), 0, List.of(
                new Window("1월", 24, firstRows, "unused"), new Window("1월", 24, laterRows, "unused"),
                new Window("연간현금흐름", 2, List.of(summary), "unused"))));

        var result = service.analyze("two tables");
        assertThat(result.rows()).extracting(PreviewRow::sourceRowNumber).containsExactly(4, 4, 101, 101, 102, 103, 103);
        assertThat(result.rows()).extracting(PreviewRow::sourceAmountColumn).containsExactly(null, 21, null, 21, null, null, 21);
        assertThat(result.rows()).extracting(PreviewRow::entryDate).containsExactly(LocalDate.of(2023, 1, 27), LocalDate.of(2023, 1, 29),
                LocalDate.of(2023, 1, 27), LocalDate.of(2023, 1, 29), null, null, null);
        assertThat(result.rows().get(0).memo()).isEqualTo("비소비분류: 장보기\n추가 품목 설명");
        assertThat(result.rows().get(0).paymentMethodName()).isEqualTo("생활비 카드");
        assertThat(result.rows().get(0).categoryGroupName()).isEqualTo("식료품");
        assertThat(result.rows().get(1).amount()).isEqualByComparingTo("15000.25");
        assertThat(result.rows().get(4).memo()).contains("20233-01-15");
        assertThat(result.readyRowCount()).isEqualTo(4);
        assertThat(result.sheetCoverage()).containsExactly(new SheetCoverage("1월", 8, 4, List.of(3, 5, 6, 104), List.of()),
                new SheetCoverage("연간현금흐름", 1, 0, List.of(2), List.of()));
        verifyNoInteractions(remote);
    }

    private static SourceRow monthlyRow(int row, String date, String title, String amount, String payment, String category,
            String alternate, String secondDate, String secondTitle, String secondAmount) {
        return sourceRow("1월", row, "", "", "", "", "", "", "", "", "", "",
                String.valueOf(row - 3), date, title, amount, payment, category, alternate,
                String.valueOf(row - 3), secondDate, secondTitle, secondAmount, "", "", "");
    }

    private static SourceRow sourceRow(String sheet, int row, String... cells) {
        return new SourceRow(new SourceReference(sheet + "-" + row, sheet, row), List.of(cells), Map.of());
    }
}
