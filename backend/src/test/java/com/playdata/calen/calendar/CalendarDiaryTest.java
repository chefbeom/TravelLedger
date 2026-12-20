package com.playdata.calen.calendar;

import static org.assertj.core.api.Assertions.*;
import com.playdata.calen.common.exception.BadRequestException;
import java.util.List;
import org.junit.jupiter.api.Test;

class CalendarDiaryTest {
    private CalendarDiaryService.Link link(int start, int end, long id) {
        return new CalendarDiaryService.Link(start, end, CalendarDiaryService.Kind.LEDGER_ENTRY, id);
    }
    @Test void validatesUtf16BoundsSurrogatesOverlapsAndDuplicates() {
        String text = "가😀나다";
        CalendarDiaryService.validate(new CalendarDiaryService.Draft(null, text, List.of(link(1, 3, 1), link(3, 4, 2))));
        for (var links : List.of(List.of(link(1, 2, 1)), List.of(link(2, 3, 1)), List.of(link(0, 6, 1)),
                List.of(link(0, 4, 1), link(3, 5, 2)), List.of(link(0, 1, 1), link(3, 4, 1)))) {
            assertThatThrownBy(() -> CalendarDiaryService.validate(new CalendarDiaryService.Draft(null, text, links))).isInstanceOf(BadRequestException.class);
        }
    }
}
