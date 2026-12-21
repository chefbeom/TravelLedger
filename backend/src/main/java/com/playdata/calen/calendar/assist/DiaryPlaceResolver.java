package com.playdata.calen.calendar.assist;

import com.playdata.calen.calendar.assist.DiaryPlaceContextLoader.Context;
import com.playdata.calen.calendar.assist.DiaryPlaceContextLoader.DayRecord;
import com.playdata.calen.calendar.assist.DiaryPlaceContextLoader.LedgerLine;
import com.playdata.calen.calendar.assist.DiaryPlaceSuggestResponse.Alternative;
import com.playdata.calen.calendar.assist.DiaryPlaceSuggestResponse.Location;
import com.playdata.calen.calendar.assist.DiaryPlaceSuggestionMerger.MergedPlace;
import com.playdata.calen.calendar.pins.DiaryPlaceNames;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Attaches coordinates to suggestions from the owner's own records only. The model never supplies a position:
 * ledger-linked travel record, then the day's located records, then a same-named place of the owner.
 */
@Component
@Transactional(readOnly = true)
public class DiaryPlaceResolver {

    public record Resolution(Location location, List<Alternative> alternatives) {}

    static final double CLUSTER_METERS = 300.0;
    static final int MAX_ALTERNATIVES = 3;
    private static final int PLACE_PROBE_ROWS = 50;

    private record Spot(Long id, String name, String region, double lat, double lng, LocalDateTime updatedAt) {}

    @PersistenceContext
    private EntityManager entities;

    public List<Resolution> resolve(Long owner, LocalDate date, List<MergedPlace> merged, Context context) {
        Map<Long, Long> travelOfLedger = new HashMap<>();
        for (LedgerLine line : context.ledger()) {
            if (line.travelRecordId() != null) travelOfLedger.put(line.id(), line.travelRecordId());
        }
        Map<Long, Object[]> travel = travelRecords(owner, new ArrayList<>(travelOfLedger.values()));
        List<Resolution> result = new ArrayList<>();
        for (MergedPlace place : merged) {
            result.add(resolveOne(owner, place, travelOfLedger, travel, context));
        }
        return result;
    }

    private Resolution resolveOne(Long owner, MergedPlace place, Map<Long, Long> travelOfLedger, Map<Long, Object[]> travel, Context context) {
        for (Long ledgerId : place.ledgerIds()) {
            Object[] row = travel.get(travelOfLedger.get(ledgerId));
            if (row != null) {
                String placeName = (String) row[2];
                String label = placeName != null && !placeName.isBlank() ? placeName : (String) row[1];
                return found(new Location(((BigDecimal) row[3]).doubleValue(), ((BigDecimal) row[4]).doubleValue(),
                        "LEDGER_TRAVEL", "TRAVEL_RECORD", (Long) row[0], label));
            }
        }
        for (DayRecord record : context.dayRecords()) {
            if (DiaryPlaceNames.similarName(place.name(), record.name())) {
                return found(new Location(record.lat(), record.lng(), "DAY_RECORD", record.kind(), record.id(), record.name()));
            }
        }
        List<Spot> spots = myPlaces(owner, place.name());
        if (spots.size() == 1) {
            Spot spot = spots.get(0);
            return found(new Location(spot.lat(), spot.lng(), "MY_PLACE", "RECORD_PLACE", spot.id(), spot.name()));
        }
        if (spots.size() > 1) {
            List<Alternative> alternatives = spots.stream().limit(MAX_ALTERNATIVES)
                    .map(spot -> new Alternative(spot.lat(), spot.lng(), spot.name(), spot.region(), "RECORD_PLACE", spot.id(), "MY_PLACE")).toList();
            return new Resolution(null, alternatives);
        }
        return new Resolution(null, List.of());
    }

    private static Resolution found(Location location) {
        return new Resolution(location, List.of());
    }

    private Map<Long, Object[]> travelRecords(Long owner, List<Long> ids) {
        Map<Long, Object[]> result = new HashMap<>();
        if (ids.isEmpty()) return result;
        for (Object[] row : entities.createQuery("select r.id, r.title, r.placeName, r.latitude, r.longitude from TravelExpenseRecord r "
                + "where r.id in :ids and r.plan.owner.id = :owner and r.latitude is not null and r.longitude is not null", Object[].class)
                .setParameter("ids", ids).setParameter("owner", owner).getResultList()) {
            result.put((Long) row[0], row);
        }
        return result;
    }

    /** Same-name places of the owner, nearby duplicates collapsed to the most recently updated one, newest first. */
    private List<Spot> myPlaces(Long owner, String name) {
        String token = longestToken(name);
        if (token == null) return List.of();
        List<Spot> matches = new ArrayList<>();
        for (Object[] row : entities.createQuery("select p.id, p.name, p.region, p.latitude, p.longitude, p.updatedAt from RecordPlace p "
                + "where p.ownerId = :owner and lower(p.name) like :probe escape '!'", Object[].class)
                .setParameter("owner", owner).setParameter("probe", "%" + escape(token.toLowerCase(Locale.ROOT)) + "%")
                .setMaxResults(PLACE_PROBE_ROWS).getResultList()) {
            if (DiaryPlaceNames.sameName((String) row[1], name)) {
                matches.add(new Spot((Long) row[0], (String) row[1], (String) row[2], (Double) row[3], (Double) row[4], (LocalDateTime) row[5]));
            }
        }
        matches.sort(Comparator.comparing(Spot::updatedAt, Comparator.nullsLast(Comparator.<LocalDateTime>reverseOrder())).thenComparing(Spot::id, Comparator.reverseOrder()));
        List<Spot> kept = new ArrayList<>();
        for (Spot spot : matches) {
            boolean duplicate = kept.stream().anyMatch(other -> DiaryPlaceNames.distanceMeters(spot.lat(), spot.lng(), other.lat(), other.lng()) <= CLUSTER_METERS);
            if (!duplicate) kept.add(spot);
        }
        return kept;
    }

    private static String longestToken(String name) {
        String best = null;
        for (String token : name.trim().split("\\s+")) {
            if (token.codePointCount(0, token.length()) >= 2
                    && (best == null || token.codePointCount(0, token.length()) > best.codePointCount(0, best.length()))) {
                best = token;
            }
        }
        return best;
    }

    private static String escape(String value) {
        return value.replace("!", "!!").replace("%", "!%").replace("_", "!_");
    }
}
