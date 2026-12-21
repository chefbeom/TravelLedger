package com.playdata.calen.calendar.pins;

/** Client-supplied pin. Server-managed fields (placeId, placeVisitId, placeRecord) are ignored by Jackson. */
public record DiaryPin(Long id, String name, Double lat, Double lng, String source, String sourceKind, Long sourceId, Boolean saveToPlace) { }
