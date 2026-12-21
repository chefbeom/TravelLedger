package com.playdata.calen.calendar.pins;

import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Owner- and date-scoped records of that day that carry coordinates. Memo columns are never read. */
@Service
@Transactional(readOnly = true)
public class DiaryPlaceCandidateService {
    static final int MAX_CANDIDATES = 50;

    @PersistenceContext private EntityManager entities;

    public List<DiaryPlaceCandidate> candidates(Long owner, LocalDate date) {
        List<DiaryPlaceCandidate> all = new ArrayList<>();
        List<Object[]> travel = entities.createQuery("select r.id, r.title, r.placeName, r.expenseTime, r.latitude, r.longitude from TravelExpenseRecord r "
                + "where r.plan.owner.id = :owner and r.expenseDate = :date and r.latitude is not null and r.longitude is not null order by r.expenseTime, r.id", Object[].class)
                .setParameter("owner", owner).setParameter("date", date).getResultList();
        Map<Long, Long> travelPlaces = new HashMap<>();
        if (!travel.isEmpty()) {
            List<Long> ids = travel.stream().map(row -> (Long) row[0]).toList();
            for (Object[] row : entities.createQuery("select p.sourceTravelRecordId, p.id from RecordPlace p where p.ownerId = :owner and p.sourceTravelRecordId in :ids", Object[].class)
                    .setParameter("owner", owner).setParameter("ids", ids).getResultList()) travelPlaces.put((Long) row[0], (Long) row[1]);
        }
        Set<Long> travelIds = new HashSet<>();
        for (Object[] row : travel) {
            Long id = (Long) row[0];
            travelIds.add(id);
            String placeName = (String) row[2];
            String name = placeName != null && !placeName.isBlank() ? placeName : (String) row[1];
            Long placeId = travelPlaces.get(id);
            all.add(new DiaryPlaceCandidate("TRAVEL_RECORD:" + id, "TRAVEL_RECORD", id, name, (LocalTime) row[3],
                    ((BigDecimal) row[4]).doubleValue(), ((BigDecimal) row[5]).doubleValue(), placeId, placeId != null));
        }
        for (Object[] row : entities.createQuery("select v.id, v.visitTime, p.id, p.name, p.latitude, p.longitude from PlaceVisit v join v.place p "
                + "where v.ownerId = :owner and p.ownerId = :owner and v.visitDate = :date order by v.visitTime, v.id", Object[].class)
                .setParameter("owner", owner).setParameter("date", date).getResultList()) {
            Long id = (Long) row[0];
            all.add(new DiaryPlaceCandidate("PLACE_VISIT:" + id, "PLACE_VISIT", id, (String) row[3], (LocalTime) row[1],
                    (Double) row[4], (Double) row[5], (Long) row[2], true));
        }
        for (Object[] row : entities.createQuery("select e.id, e.title, e.entryTime, r.id, r.latitude, r.longitude from LedgerEntry e, TravelExpenseRecord r "
                + "where e.owner.id = :owner and e.deletedAt is null and e.entryDate = :date and e.travelRecordId = r.id and r.plan.owner.id = :owner "
                + "and r.latitude is not null and r.longitude is not null order by e.entryTime, e.id", Object[].class)
                .setParameter("owner", owner).setParameter("date", date).getResultList()) {
            if (travelIds.contains((Long) row[3])) continue;
            Long id = (Long) row[0];
            all.add(new DiaryPlaceCandidate("LEDGER_ENTRY:" + id, "LEDGER_ENTRY", id, (String) row[1], (LocalTime) row[2],
                    ((BigDecimal) row[4]).doubleValue(), ((BigDecimal) row[5]).doubleValue(), null, false));
        }
        all.sort(Comparator.comparing(DiaryPlaceCandidate::time, Comparator.nullsLast(Comparator.naturalOrder())));
        return all.size() > MAX_CANDIDATES ? new ArrayList<>(all.subList(0, MAX_CANDIDATES)) : all;
    }
}
