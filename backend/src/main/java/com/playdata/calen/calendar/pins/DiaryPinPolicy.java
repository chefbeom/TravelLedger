package com.playdata.calen.calendar.pins;

import com.playdata.calen.calendar.CalendarDiaryService;
import com.playdata.calen.common.exception.BadRequestException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Pure validation and normalization of diary pins. */
public final class DiaryPinPolicy {
    public static final int MAX_PINS = 30;
    public static final int NAME_MAX = 60;
    public static final long MAX_ID = 9_007_199_254_740_991L;
    public static final Set<String> SOURCES = Set.of("MANUAL", "AI", "DAY_RECORD", "MY_PLACE", "SEARCH");
    public static final Set<String> SOURCE_KINDS = Set.of("LEDGER_ENTRY", "TRAVEL_RECORD", "PLACE_VISIT", "RECORD_PLACE");

    static final String FORMAT_MESSAGE = "일기 지도 핀을 확인해 주세요.";
    static final String LIMIT_MESSAGE = "핀은 30개까지 남길 수 있습니다.";
    static final String LINK_MESSAGE = "본문 연결이 가리키는 핀이 없습니다.";

    private DiaryPinPolicy() { }

    public static List<StoredDiaryPin> normalize(List<DiaryPin> pins) {
        if (pins == null) throw invalid();
        if (pins.size() > MAX_PINS) throw new BadRequestException(LIMIT_MESSAGE);
        List<StoredDiaryPin> result = new ArrayList<>(pins.size());
        Set<Long> ids = new HashSet<>();
        for (DiaryPin pin : pins) {
            if (pin == null || pin.id() == null || pin.id() < 1 || pin.id() > MAX_ID || !ids.add(pin.id())) throw invalid();
            String name = pin.name() == null ? "" : pin.name().strip();
            int length = name.codePointCount(0, name.length());
            if (length < 1 || length > NAME_MAX || hasForbiddenCharacter(name)) throw invalid();
            double lat = coordinate(pin.lat(), 90), lng = coordinate(pin.lng(), 180);
            String source = pin.source() == null ? "MANUAL" : pin.source();
            if (!SOURCES.contains(source)) throw invalid();
            if ((pin.sourceKind() == null) != (pin.sourceId() == null)) throw invalid();
            if (pin.sourceKind() != null && (!SOURCE_KINDS.contains(pin.sourceKind()) || pin.sourceId() <= 0)) throw invalid();
            result.add(new StoredDiaryPin(pin.id(), name, lat, lng, source, pin.sourceKind(), pin.sourceId(),
                    Boolean.TRUE.equals(pin.saveToPlace()), null, null));
        }
        return result;
    }

    public static void requirePinLinks(List<CalendarDiaryService.Link> links, List<StoredDiaryPin> pins) {
        Set<Long> ids = new HashSet<>();
        pins.forEach(pin -> ids.add(pin.id()));
        for (CalendarDiaryService.Link link : links) {
            if (link.kind() == CalendarDiaryService.Kind.DIARY_PIN && !ids.contains(link.id()))
                throw new BadRequestException(LINK_MESSAGE);
        }
    }

    private static double coordinate(Double value, double limit) {
        if (value == null || value.isNaN() || value.isInfinite() || value < -limit || value > limit) throw invalid();
        return BigDecimal.valueOf(value).setScale(6, RoundingMode.HALF_UP).doubleValue();
    }

    public static boolean hasForbiddenCharacter(String name) {
        return name.codePoints().anyMatch(cp -> Character.getType(cp) == Character.CONTROL
                || cp == 0x061C || cp == 0x200E || cp == 0x200F || (cp >= 0x202A && cp <= 0x202E)
                || (cp >= 0x2066 && cp <= 0x2069) || cp == 0xFEFF);
    }

    private static BadRequestException invalid() {
        return new BadRequestException(FORMAT_MESSAGE);
    }
}
