package com.playdata.calen.calendar.pins;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.playdata.calen.calendar.CalendarDiaryService.Kind;
import com.playdata.calen.calendar.CalendarDiaryService.Link;
import com.playdata.calen.common.exception.BadRequestException;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class DiaryPinPolicyTest {
    private static DiaryPin pin(Long id, String name, Double lat, Double lng) {
        return new DiaryPin(id, name, lat, lng, null, null, null, null);
    }

    private static DiaryPin ok(long id) { return pin(id, "동네 빵집", 37.5665, 126.978); }

    private static void rejects(DiaryPin pin, String message) {
        assertThatThrownBy(() -> DiaryPinPolicy.normalize(List.of(pin))).isInstanceOf(BadRequestException.class).hasMessage(message);
    }

    @Test void rejectsMoreThanThirtyPins() {
        List<DiaryPin> pins = new ArrayList<>();
        for (long i = 1; i <= 31; i++) pins.add(ok(i));
        assertThatThrownBy(() -> DiaryPinPolicy.normalize(pins)).isInstanceOf(BadRequestException.class).hasMessage("핀은 30개까지 남길 수 있습니다.");
        assertThat(DiaryPinPolicy.normalize(pins.subList(0, 30))).hasSize(30);
    }

    @Test void rejectsBadIds() {
        String message = "일기 지도 핀을 확인해 주세요.";
        rejects(ok(0), message); rejects(ok(-4), message); rejects(ok(9_007_199_254_740_992L), message);
        rejects(pin(null, "a", 1.0, 1.0), message);
        assertThat(DiaryPinPolicy.normalize(List.of(ok(9_007_199_254_740_991L)))).hasSize(1);
        assertThatThrownBy(() -> DiaryPinPolicy.normalize(List.of(ok(5), ok(5)))).isInstanceOf(BadRequestException.class).hasMessage(message);
    }

    @Test void rejectsBadNames() {
        String message = "일기 지도 핀을 확인해 주세요.";
        rejects(pin(1L, "   ", 1.0, 1.0), message); rejects(pin(1L, null, 1.0, 1.0), message);
        rejects(pin(1L, "가".repeat(61), 1.0, 1.0), message);
        rejects(pin(1L, "빵\u0007집", 1.0, 1.0), message); rejects(pin(1L, "빵\u202E집", 1.0, 1.0), message);
        assertThat(DiaryPinPolicy.normalize(List.of(pin(1L, "  " + "가".repeat(60) + "  ", 1.0, 1.0))).get(0).name()).hasSize(60);
        assertThat(DiaryPinPolicy.normalize(List.of(pin(1L, "😀".repeat(60), 1.0, 1.0)))).hasSize(1);
    }

    @Test void rejectsBadCoordinates() {
        String message = "일기 지도 핀을 확인해 주세요.";
        rejects(pin(1L, "a", 90.1, 0.0), message); rejects(pin(1L, "a", 0.0, -180.1), message);
        rejects(pin(1L, "a", Double.NaN, 0.0), message); rejects(pin(1L, "a", 0.0, Double.POSITIVE_INFINITY), message);
        rejects(pin(1L, "a", null, 0.0), message); rejects(pin(1L, "a", 0.0, null), message);
    }

    @Test void roundsToSixDigitsAndDefaultsSource() {
        StoredDiaryPin stored = DiaryPinPolicy.normalize(List.of(pin(1L, "동네 빵집", 37.12345678, 126.9999995))).get(0);
        assertThat(stored.lat()).isEqualTo(37.123457);
        assertThat(stored.lng()).isEqualTo(127.0);
        assertThat(stored.source()).isEqualTo("MANUAL");
        assertThat(stored.saveToPlace()).isFalse();
        assertThat(stored.placeId()).isNull();
        assertThat(stored.placeVisitId()).isNull();
    }

    @Test void validatesSources() {
        String message = "일기 지도 핀을 확인해 주세요.";
        rejects(new DiaryPin(1L, "a", 1.0, 1.0, "ROBOT", null, null, null), message);
        rejects(new DiaryPin(1L, "a", 1.0, 1.0, null, "RECORD_PLACE", null, null), message);
        rejects(new DiaryPin(1L, "a", 1.0, 1.0, null, null, 4L, null), message);
        rejects(new DiaryPin(1L, "a", 1.0, 1.0, null, "UNKNOWN", 4L, null), message);
        rejects(new DiaryPin(1L, "a", 1.0, 1.0, null, "RECORD_PLACE", 0L, null), message);
        var good = DiaryPinPolicy.normalize(List.of(new DiaryPin(1L, "a", 1.0, 1.0, "AI", "RECORD_PLACE", 4L, true))).get(0);
        assertThat(good.source()).isEqualTo("AI");
        assertThat(good.saveToPlace()).isTrue();
    }

    @Test void searchSourceIsAccepted() {
        var pin = DiaryPinPolicy.normalize(List.of(new DiaryPin(1L, "메가박스 홍대", 37.5568, 126.9224, "SEARCH", null, null, null))).get(0);
        assertThat(pin.source()).isEqualTo("SEARCH");
        assertThat(pin.sourceKind()).isNull();
    }

    @Test void pinLinksMustPointAtPins() {
        var pins = DiaryPinPolicy.normalize(List.of(ok(7)));
        DiaryPinPolicy.requirePinLinks(List.of(new Link(0, 2, Kind.DIARY_PIN, 7L), new Link(3, 4, Kind.LEDGER_ENTRY, 99L)), pins);
        assertThatThrownBy(() -> DiaryPinPolicy.requirePinLinks(List.of(new Link(0, 2, Kind.DIARY_PIN, 8L)), pins))
                .isInstanceOf(BadRequestException.class).hasMessage("본문 연결이 가리키는 핀이 없습니다.");
    }
}
