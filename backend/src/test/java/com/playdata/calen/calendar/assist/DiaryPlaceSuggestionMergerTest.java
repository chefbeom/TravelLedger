package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;

import com.playdata.calen.calendar.assist.DiaryPlaceOutputPolicy.RawPlace;
import com.playdata.calen.calendar.assist.DiaryPlaceSuggestionMerger.MergedPlace;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class DiaryPlaceSuggestionMergerTest {
    private static RawPlace place(String name, String quote, Long... ids) {
        return new RawPlace(name, quote, List.of(ids));
    }

    @Test void mergesSameKey() {
        var merged = DiaryPlaceSuggestionMerger.merge(List.of(place("메가박스 홍대", "메가박스 홍대"), place("메가박스 홍대점", null, 12L)));
        assertThat(merged).hasSize(1);
        assertThat(merged.get(0).name()).isEqualTo("메가박스 홍대");
        assertThat(merged.get(0).textQuote()).isEqualTo("메가박스 홍대");
        assertThat(merged.get(0).ledgerIds()).containsExactly(12L);
        assertThat(merged.get(0).key()).isEqualTo("s1");
    }

    @Test void mergesBySharedLedgerId() {
        var merged = DiaryPlaceSuggestionMerger.merge(List.of(place("(주)메가박스중앙 홍대점", null, 12L), place("영화관", "영화관", 12L, 14L)));
        assertThat(merged).hasSize(1);
        assertThat(merged.get(0).name()).isEqualTo("영화관");
        assertThat(merged.get(0).ledgerIds()).containsExactly(12L, 14L);
    }

    @Test void mergesFourCharacterContainmentButNotThree() {
        assertThat(DiaryPlaceSuggestionMerger.merge(List.of(place("동네빵집", "동네빵집"), place("우리동네빵집가게", null, 1L)))).hasSize(1);
        assertThat(DiaryPlaceSuggestionMerger.merge(List.of(place("빵집이", "빵집이"), place("동네빵집이야기", null, 1L)))).hasSize(2);
    }

    @Test void prefersTheNameWithAQuoteThenTheLongerKey() {
        var merged = DiaryPlaceSuggestionMerger.merge(List.of(place("메가박스 홍대점 본관", null, 1L), place("메가박스 홍대점", "메가박스 홍대점")));
        assertThat(merged).hasSize(1);
        assertThat(merged.get(0).name()).isEqualTo("메가박스 홍대점");
        var noQuote = DiaryPlaceSuggestionMerger.merge(List.of(place("메가박스 홍대", null, 1L), place("메가박스 홍대 본관", null, 1L)));
        assertThat(noQuote.get(0).name()).isEqualTo("메가박스 홍대 본관");
    }

    @Test void keepsOrderAndCapsAtEight() {
        List<RawPlace> many = new ArrayList<>();
        for (int i = 1; i <= 12; i++) many.add(place("장소" + (char) ('가' + i * 3) + "이름" + i, "q" + i));
        var merged = DiaryPlaceSuggestionMerger.merge(many);
        assertThat(merged).hasSize(8);
        assertThat(merged.stream().map(MergedPlace::key).toList()).containsExactly("s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8");
        assertThat(merged.get(0).textQuote()).isEqualTo("q1");
        assertThat(merged.get(7).textQuote()).isEqualTo("q8");
    }

    @Test void capsLedgerIdsAtFive() {
        var merged = DiaryPlaceSuggestionMerger.merge(List.of(place("가게", null, 1L, 2L, 3L), place("가게", null, 4L, 5L, 6L, 7L)));
        assertThat(merged.get(0).ledgerIds()).containsExactly(1L, 2L, 3L, 4L, 5L);
    }
}
