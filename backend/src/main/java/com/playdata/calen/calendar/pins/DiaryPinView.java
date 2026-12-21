package com.playdata.calen.calendar.pins;

/** Pin as returned to the client: stored fields plus the derived place-record state. */
public record DiaryPinView(long id, String name, double lat, double lng, String source, String sourceKind, Long sourceId,
                           boolean saveToPlace, Long placeId, Long placeVisitId, String placeRecord) {
    public static DiaryPinView of(StoredDiaryPin pin, String placeRecord) {
        return new DiaryPinView(pin.id(), pin.name(), pin.lat(), pin.lng(), pin.source(), pin.sourceKind(), pin.sourceId(),
                pin.saveToPlace(), pin.placeId(), pin.placeVisitId(), placeRecord);
    }
}
