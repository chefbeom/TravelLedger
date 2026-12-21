package com.playdata.calen.calendar.pins;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** Pin as persisted in {@code calendar_diaries.pins_json}, including server-managed place links. */
@JsonIgnoreProperties(ignoreUnknown = true)
public record StoredDiaryPin(long id, String name, double lat, double lng, String source, String sourceKind, Long sourceId,
                             boolean saveToPlace, Long placeId, Long placeVisitId) {
    public StoredDiaryPin withPlace(Long placeId, Long placeVisitId) {
        return new StoredDiaryPin(id, name, lat, lng, source, sourceKind, sourceId, saveToPlace, placeId, placeVisitId);
    }
}
