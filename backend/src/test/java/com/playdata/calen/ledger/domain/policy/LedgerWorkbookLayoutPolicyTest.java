package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.SourceReference;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.SourceRow;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Window;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class LedgerWorkbookLayoutPolicyTest {
    @Test void readsTheExistingMonthlyTemplateColumnsWithoutGuessingADateForItsBlankCells() {
        var header = monthlyRow(3, Map.of(), "No.", "거래일", "지출내용", "지출금액(원)", "지출방법", "소비분류");
        var withDate = monthlyRow(4, Map.of(), "1", "2024-01-15", "지출 예시", "1,500", "테스트 카드", "식비");
        var withMergedDate = monthlyRow(5, Map.of(12, "2024-01-15"), "2", "", "같은 날짜에 병합된 거래", "2,750", "", "");
        var templateSlot = monthlyRow(6, Map.of(12, "2024-01-15"), "3", "", "", "0", "", "");
        var withoutDate = monthlyRow(7, Map.of(), "4", "", "날짜 미입력", "3,300", "", "");
        var window = new Window("1월", 16, List.of(header, withDate, withMergedDate, templateSlot, withoutDate), "");

        var tables = LedgerWorkbookLayoutPolicy.inferTables(window);
        assertThat(tables).singleElement().satisfies(table -> {
            assertThat(table.dateColumn()).isEqualTo(12);
            assertThat(table.amountColumn()).isEqualTo(14);
            assertThat(table.lastDataRow()).isEqualTo(7);
        });
        var extraction = LedgerWorkbookLayoutPolicy.read(window, tables);
        assertThat(extraction.rows()).hasSize(3);
        assertThat(extraction.rows().get(0).paymentMethodName()).isEqualTo("테스트 카드");
        assertThat(extraction.rows().get(0).categoryGroupName()).isEqualTo("식비");
        assertThat(extraction.rows().get(1).entryDate()).isEqualTo("2024-01-15");
        assertThat(extraction.rows().get(2).entryDate()).isEmpty();
        assertThat(extraction.excludedRows()).extracting(row -> row.sourceId()).containsExactly("row-3", "row-6");
    }

    @Test void defersAmbiguousMoneyColumnsAndAnUnknownDirectionToStructuralReview() {
        var data = new SourceRow(new SourceReference("data", "1월", 4), List.of("2024-01-15", "예시", "1200"), Map.of());
        for (var cells : List.of(List.of("날짜", "내용", "금액"), List.of("날짜", "내용", "금액", "승인금액", "구분"))) {
            var header = new SourceRow(new SourceReference("header", "1월", 3), cells, Map.of());
            var window = new Window("1월", cells.size(), List.of(header, data), "");
            assertThat(LedgerWorkbookLayoutPolicy.inferTables(window)).isEmpty();
        }
    }

    private static SourceRow monthlyRow(int row, Map<Integer, String> dates, String... cells) {
        var withLeadingColumns = new ArrayList<>(Collections.nCopies(10, ""));
        withLeadingColumns.addAll(List.of(cells));
        return new SourceRow(new SourceReference("row-" + row, "1월", row), List.copyOf(withLeadingColumns), dates);
    }
}
