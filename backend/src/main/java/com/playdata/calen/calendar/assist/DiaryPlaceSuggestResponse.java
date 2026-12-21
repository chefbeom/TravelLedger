package com.playdata.calen.calendar.assist;

import java.util.List;

/** Suggestions only; the server never writes the diary or place records from them. */
public record DiaryPlaceSuggestResponse(List<Suggestion> suggestions, int usedLedgerCount, boolean textTruncated) {

    public record Suggestion(String key, String name, String textQuote, Integer textStart, Integer textEnd,
                             List<Long> ledgerIds, Location location, List<Alternative> alternatives) {}

    public record Location(double lat, double lng, String matchedBy, String sourceKind, Long sourceId, String label) {}

    public record Alternative(double lat, double lng, String label, String region, String sourceKind, Long sourceId, String origin) {}
}
