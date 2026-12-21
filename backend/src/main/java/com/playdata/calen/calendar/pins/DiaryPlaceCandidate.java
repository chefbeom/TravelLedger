package com.playdata.calen.calendar.pins;

import com.fasterxml.jackson.annotation.JsonFormat;
import java.time.LocalTime;

public record DiaryPlaceCandidate(String key, String kind, Long id, String name,
                                  @JsonFormat(pattern = "HH:mm") LocalTime time,
                                  double lat, double lng, Long placeId, boolean inPlaceRecords) { }
