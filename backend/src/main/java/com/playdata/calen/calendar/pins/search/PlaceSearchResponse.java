package com.playdata.calen.calendar.pins.search;

import java.util.List;

/** {@code provider} is "KAKAO" or "NOMINATIM". {@code submitRequired}: Nominatim only searches on an explicit submit. */
public record PlaceSearchResponse(String provider, List<PlaceHit> results, boolean submitRequired) {}
