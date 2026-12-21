package com.playdata.calen.calendar.pins;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class DiaryPlaceNamesTest {
    @Test void keyFollowsTheSharedTable() {
        String[][] table = {
                {"메가박스 홍대", "메가박스홍대"}, {"메가박스 홍대점", "메가박스홍대"}, {"메가박스홍대 지점", "메가박스홍대"},
                {"(주)메가박스중앙 홍대점", "메가박스중앙홍대"}, {"㈜동네빵집", "동네빵집"}, {"Starbucks 홍대역점", "starbucks홍대역"},
                {"ＣＵ  편의점", "cu편의"}, {"본점", "본점"}, {"점", "점"}, {"카페·베이커리!", "카페베이커리"}, {"  ", ""}};
        for (String[] row : table) assertThat(DiaryPlaceNames.key(row[0])).as(row[0]).isEqualTo(row[1]);
        assertThat(DiaryPlaceNames.key(null)).isEmpty();
    }

    @Test void sameNameIgnoresBranchSuffixButNeverMatchesEmptyKeys() {
        assertThat(DiaryPlaceNames.sameName("메가박스 홍대", "메가박스 홍대점")).isTrue();
        assertThat(DiaryPlaceNames.sameName("메가박스 홍대", "메가박스 강남")).isFalse();
        assertThat(DiaryPlaceNames.sameName("!!!", "???")).isFalse();
    }

    @Test void similarNameBoundary() {
        assertThat(DiaryPlaceNames.similarName("동네 빵집", "동네 빵집")).isTrue();
        // 3-character key contained in a longer key is not similar
        assertThat(DiaryPlaceNames.similarName("빵집이", "동네빵집이야기")).isFalse();
        // 4-character key contained in a longer key is similar
        assertThat(DiaryPlaceNames.similarName("동네빵집", "우리동네빵집가게")).isTrue();
        assertThat(DiaryPlaceNames.similarName("", "동네빵집")).isFalse();
    }

    @Test void haversineDistance() {
        // 0.00135 degrees of latitude is about 150 m; 0.0018 is about 200 m.
        double near = DiaryPlaceNames.distanceMeters(37.5665, 126.9780, 37.5665 + 0.00135, 126.9780);
        double far = DiaryPlaceNames.distanceMeters(37.5665, 126.9780, 37.5665 + 0.0018, 126.9780);
        assertThat(near).isBetween(145.0, 155.0);
        assertThat(far).isBetween(195.0, 205.0);
        assertThat(DiaryPlaceNames.distanceMeters(37.5, 127.0, 37.5, 127.0)).isZero();
    }
}
