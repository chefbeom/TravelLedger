package com.playdata.calen.calendar.assist;

import com.playdata.calen.calendar.pins.DiaryPlaceCandidate;
import com.playdata.calen.calendar.pins.DiaryPlaceCandidateService;
import com.playdata.calen.ledger.domain.EntryType;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Short read-only transaction that gathers what the place finder may use: the owner's expense lines of the
 * diary date (time, title, category only; never amounts, memos or payment methods) and the owner's located
 * records of that day for coordinate resolution (never sent to the model).
 */
@Component
@Transactional(readOnly = true)
public class DiaryPlaceContextLoader {

    public record LedgerLine(Long id, LocalTime time, String title, String category, Long travelRecordId) {}

    public record DayRecord(String kind, Long id, String name, double lat, double lng) {}

    public record Context(List<LedgerLine> ledger, List<DayRecord> dayRecords) {}

    private static final int FETCH_CAP = 500;

    @PersistenceContext
    private EntityManager entities;

    private final DiaryPlaceCandidateService candidates;
    private final DiaryAssistProperties properties;

    public DiaryPlaceContextLoader(DiaryPlaceCandidateService candidates, DiaryAssistProperties properties) {
        this.candidates = candidates;
        this.properties = properties;
    }

    public Context load(Long owner, LocalDate date, boolean includeLedger) {
        if (owner == null || date == null) {
            return new Context(List.of(), List.of());
        }
        List<LedgerLine> ledger = new ArrayList<>();
        if (includeLedger) {
            for (Object[] row : entities.createQuery("select e.id, e.entryTime, e.title, g.name, e.travelRecordId from LedgerEntry e "
                            + "left join e.categoryGroup g "
                            + "where e.owner.id = :owner and e.entryDate = :date and e.entryType = :type "
                            + "and e.deletedAt is null and e.cancelledAt is null and e.adjustmentType is null", Object[].class)
                    .setParameter("owner", owner).setParameter("date", date).setParameter("type", EntryType.EXPENSE)
                    .setMaxResults(FETCH_CAP).getResultList()) {
                ledger.add(new LedgerLine((Long) row[0], (LocalTime) row[1], (String) row[2], (String) row[3], (Long) row[4]));
            }
            ledger.sort(Comparator.comparing(LedgerLine::time, Comparator.nullsLast(Comparator.<LocalTime>naturalOrder()))
                    .thenComparing(LedgerLine::id));
            if (ledger.size() > properties.getPlaceMaxLedgerItems()) {
                ledger = new ArrayList<>(ledger.subList(0, properties.getPlaceMaxLedgerItems()));
            }
        }
        List<DayRecord> records = new ArrayList<>();
        for (DiaryPlaceCandidate candidate : candidates.candidates(owner, date)) {
            if ("TRAVEL_RECORD".equals(candidate.kind()) || "PLACE_VISIT".equals(candidate.kind())) {
                records.add(new DayRecord(candidate.kind(), candidate.id(), candidate.name(), candidate.lat(), candidate.lng()));
            }
        }
        return new Context(ledger, records);
    }
}
