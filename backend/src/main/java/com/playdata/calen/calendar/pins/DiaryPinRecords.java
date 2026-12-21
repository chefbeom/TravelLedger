package com.playdata.calen.calendar.pins;

import com.playdata.calen.recordmap.application.port.in.WriteRecordMapUseCase;
import com.playdata.calen.recordmap.domain.model.RecordMapWriteData.PlaceDraft;
import com.playdata.calen.recordmap.domain.model.RecordMapWriteData.VisitDraft;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Turns opted-in pins into place-record visits and reports their state. Never edits or deletes
 * existing places or visits: removing a pin, unchecking it, renaming or moving it leaves them alone.
 */
@Component
public class DiaryPinRecords {
    static final double REUSE_METERS = 150.0;
    private static final double LAT_BOX = 0.0015;

    @PersistenceContext private EntityManager entities;
    private final WriteRecordMapUseCase writes;

    public DiaryPinRecords(WriteRecordMapUseCase writes) {
        this.writes = writes;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public List<StoredDiaryPin> applyPlaceRecords(Long owner, LocalDate date, List<StoredDiaryPin> next, List<StoredDiaryPin> stored) {
        Map<Long, StoredDiaryPin> previous = new HashMap<>();
        stored.forEach(pin -> previous.put(pin.id(), pin));
        List<StoredDiaryPin> inherited = new ArrayList<>(next.size());
        for (StoredDiaryPin pin : next) {
            StoredDiaryPin old = previous.get(pin.id());
            inherited.add(old == null ? pin.withPlace(null, null) : pin.withPlace(old.placeId(), old.placeVisitId()));
        }
        Map<Long, Long> inSource = inSource(owner, date, inherited);
        List<StoredDiaryPin> result = new ArrayList<>(inherited.size());
        for (StoredDiaryPin pin : inherited) {
            if (inSource.containsKey(pin.id())) {
                result.add(pin.withPlace(inSource.get(pin.id()), pin.placeVisitId()));
            } else if (pin.saveToPlace() && pin.placeVisitId() == null) {
                result.add(create(owner, date, pin));
            } else {
                result.add(pin);
            }
        }
        return result;
    }

    @Transactional(readOnly = true)
    public List<DiaryPinView> describe(Long owner, LocalDate date, List<StoredDiaryPin> pins) {
        if (pins.isEmpty()) return List.of();
        Map<Long, Long> inSource = inSource(owner, date, pins);
        List<Long> visitIds = pins.stream().map(StoredDiaryPin::placeVisitId).filter(java.util.Objects::nonNull).distinct().toList();
        Set<Long> existing = new HashSet<>();
        if (!visitIds.isEmpty()) {
            existing.addAll(entities.createQuery("select v.id from PlaceVisit v where v.id in :ids and v.ownerId = :owner", Long.class)
                    .setParameter("ids", visitIds).setParameter("owner", owner).getResultList());
        }
        List<DiaryPinView> views = new ArrayList<>(pins.size());
        for (StoredDiaryPin pin : pins) {
            String state;
            if (inSource.containsKey(pin.id())) state = "IN_SOURCE";
            else if (pin.placeVisitId() != null) state = existing.contains(pin.placeVisitId()) ? "LINKED" : "MISSING";
            else state = "NONE";
            views.add(DiaryPinView.of(pin, state));
        }
        return views;
    }

    /** Pins whose source already is a visit on this date or an imported travel place; maps pin id to place id. */
    private Map<Long, Long> inSource(Long owner, LocalDate date, List<StoredDiaryPin> pins) {
        Map<Long, Long> result = new HashMap<>();
        Map<Long, List<Long>> visitPins = new HashMap<>(), travelPins = new HashMap<>();
        for (StoredDiaryPin pin : pins) {
            if (pin.sourceId() == null) continue;
            if ("PLACE_VISIT".equals(pin.sourceKind())) visitPins.computeIfAbsent(pin.sourceId(), k -> new ArrayList<>()).add(pin.id());
            else if ("TRAVEL_RECORD".equals(pin.sourceKind())) travelPins.computeIfAbsent(pin.sourceId(), k -> new ArrayList<>()).add(pin.id());
        }
        if (!visitPins.isEmpty()) {
            for (Object[] row : entities.createQuery("select v.id, p.id from PlaceVisit v join v.place p where v.id in :ids and v.ownerId = :owner and p.ownerId = :owner and v.visitDate = :date", Object[].class)
                    .setParameter("ids", visitPins.keySet()).setParameter("owner", owner).setParameter("date", date).getResultList()) {
                visitPins.get((Long) row[0]).forEach(pinId -> result.put(pinId, (Long) row[1]));
            }
        }
        if (!travelPins.isEmpty()) {
            for (Object[] row : entities.createQuery("select p.sourceTravelRecordId, p.id from RecordPlace p where p.ownerId = :owner and p.sourceTravelRecordId in :ids", Object[].class)
                    .setParameter("ids", travelPins.keySet()).setParameter("owner", owner).getResultList()) {
                travelPins.get((Long) row[0]).forEach(pinId -> result.put(pinId, (Long) row[1]));
            }
        }
        return result;
    }

    private StoredDiaryPin create(Long owner, LocalDate date, StoredDiaryPin pin) {
        Long placeId = reusablePlace(owner, pin);
        if (placeId == null) {
            placeId = writes.savePlace(owner, null, new PlaceDraft(pin.name(), null, null, null, pin.lat(), pin.lng(), false, List.of()));
        }
        Long visitId = sameDayVisit(owner, date, placeId, pin.name());
        if (visitId == null) {
            visitId = writes.saveVisit(owner, placeId, null, new VisitDraft(pin.name(), null, date, null));
        }
        return pin.withPlace(placeId, visitId);
    }

    private Long reusablePlace(Long owner, StoredDiaryPin pin) {
        if ("RECORD_PLACE".equals(pin.sourceKind()) && pin.sourceId() != null) {
            for (Object[] row : entities.createQuery("select p.id, p.latitude, p.longitude from RecordPlace p where p.id = :id and p.ownerId = :owner", Object[].class)
                    .setParameter("id", pin.sourceId()).setParameter("owner", owner).getResultList()) {
                if (DiaryPlaceNames.distanceMeters(pin.lat(), pin.lng(), (Double) row[1], (Double) row[2]) <= REUSE_METERS) return (Long) row[0];
            }
        }
        if (DiaryPlaceNames.key(pin.name()).isEmpty()) return null;
        double lngBox = LAT_BOX / Math.max(0.01, Math.cos(Math.toRadians(pin.lat())));
        Long best = null;
        double bestDistance = Double.MAX_VALUE;
        for (Object[] row : entities.createQuery("select p.id, p.name, p.latitude, p.longitude from RecordPlace p where p.ownerId = :owner and p.latitude between :s and :n and p.longitude between :w and :e", Object[].class)
                .setParameter("owner", owner).setParameter("s", pin.lat() - LAT_BOX).setParameter("n", pin.lat() + LAT_BOX)
                .setParameter("w", pin.lng() - lngBox).setParameter("e", pin.lng() + lngBox).getResultList()) {
            if (!DiaryPlaceNames.sameName((String) row[1], pin.name())) continue;
            double distance = DiaryPlaceNames.distanceMeters(pin.lat(), pin.lng(), (Double) row[2], (Double) row[3]);
            if (distance <= REUSE_METERS && distance < bestDistance) { best = (Long) row[0]; bestDistance = distance; }
        }
        return best;
    }

    private Long sameDayVisit(Long owner, LocalDate date, Long placeId, String name) {
        if (DiaryPlaceNames.key(name).isEmpty()) return null;
        for (Object[] row : entities.createQuery("select v.id, v.title from PlaceVisit v where v.ownerId = :owner and v.place.id = :place and v.visitDate = :date order by v.id", Object[].class)
                .setParameter("owner", owner).setParameter("place", placeId).setParameter("date", date).getResultList()) {
            if (DiaryPlaceNames.sameName((String) row[1], name)) return (Long) row[0];
        }
        return null;
    }
}
