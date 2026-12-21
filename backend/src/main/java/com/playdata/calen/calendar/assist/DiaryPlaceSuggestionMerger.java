package com.playdata.calen.calendar.assist;

import com.playdata.calen.calendar.assist.DiaryPlaceOutputPolicy.RawPlace;
import com.playdata.calen.calendar.pins.DiaryPlaceNames;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

/** Pure: collapses suggestions that name the same place (same key, shared ledger line, or similar name). */
public final class DiaryPlaceSuggestionMerger {

    public record MergedPlace(String key, String name, String textQuote, List<Long> ledgerIds) {}

    static final int MAX_SUGGESTIONS = 8;

    private DiaryPlaceSuggestionMerger() {
    }

    public static List<MergedPlace> merge(List<RawPlace> places) {
        int n = places.size();
        int[] parent = new int[n];
        for (int i = 0; i < n; i++) parent[i] = i;
        for (int i = 0; i < n; i++) {
            for (int j = i + 1; j < n; j++) {
                if (related(places.get(i), places.get(j))) {
                    parent[find(parent, j)] = find(parent, i);
                }
            }
        }
        List<List<RawPlace>> groups = new ArrayList<>();
        List<Integer> roots = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            int root = find(parent, i);
            int slot = roots.indexOf(root);
            if (slot < 0) {
                roots.add(root);
                groups.add(new ArrayList<>());
                slot = groups.size() - 1;
            }
            groups.get(slot).add(places.get(i));
        }
        List<MergedPlace> merged = new ArrayList<>();
        for (List<RawPlace> group : groups) {
            if (merged.size() >= MAX_SUGGESTIONS) {
                break;
            }
            merged.add(new MergedPlace("s" + (merged.size() + 1), name(group), quote(group), ledgerIds(group)));
        }
        return merged;
    }

    private static boolean related(RawPlace a, RawPlace b) {
        if (DiaryPlaceNames.sameName(a.name(), b.name()) || DiaryPlaceNames.similarName(a.name(), b.name())) {
            return true;
        }
        for (Long id : a.ledgerIds()) {
            if (b.ledgerIds().contains(id)) return true;
        }
        return false;
    }

    private static int find(int[] parent, int index) {
        while (parent[index] != index) {
            parent[index] = parent[parent[index]];
            index = parent[index];
        }
        return index;
    }

    private static String name(List<RawPlace> group) {
        RawPlace best = null;
        boolean bestQuoted = false;
        int bestLength = -1;
        for (RawPlace place : group) {
            boolean quoted = place.textQuote() != null;
            int length = DiaryPlaceNames.key(place.name()).length();
            if (best == null || (quoted && !bestQuoted) || (quoted == bestQuoted && length > bestLength)) {
                best = place;
                bestQuoted = quoted;
                bestLength = length;
            }
        }
        return best.name();
    }

    private static String quote(List<RawPlace> group) {
        return group.stream().map(RawPlace::textQuote).filter(java.util.Objects::nonNull).findFirst().orElse(null);
    }

    private static List<Long> ledgerIds(List<RawPlace> group) {
        LinkedHashSet<Long> ids = new LinkedHashSet<>();
        group.forEach(place -> ids.addAll(place.ledgerIds()));
        return ids.stream().limit(DiaryPlaceOutputPolicy.MAX_LEDGER_IDS).toList();
    }
}
