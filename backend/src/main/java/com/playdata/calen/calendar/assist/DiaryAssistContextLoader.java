package com.playdata.calen.calendar.assist;

import com.playdata.calen.calendar.assist.DiaryAssistInput.Item;
import com.playdata.calen.calendar.assist.DiaryAssistInput.Kind;
import com.playdata.calen.ledger.domain.EntryType;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.NumberFormat;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Reads only the items the user picked, scoped to the owner and the diary date, in a short
 * read-only transaction. Memo columns are never selected. Mismatching ids are silently dropped.
 */
@Component
@Transactional(readOnly = true)
public class DiaryAssistContextLoader {

    /** Plain value object; no entity or lazy proxy escapes the transaction. */
    public record ContextItem(
            Kind kind, Long id, LocalTime time, boolean allDay, String title,
            String subtype, String extra, String amountText) {}

    @PersistenceContext
    private EntityManager entities;

    public List<ContextItem> load(Long owner, LocalDate date, List<Item> items, boolean includeAmounts) {
        List<ContextItem> result = new ArrayList<>();
        if (owner == null || date == null || items == null || items.isEmpty()) {
            return result;
        }
        for (Kind kind : Kind.values()) {
            List<Long> ids = items.stream().filter(item -> item.kind() == kind).map(Item::id).distinct().toList();
            if (ids.isEmpty()) {
                continue;
            }
            switch (kind) {
                case EVENT -> events(owner, date, ids, result);
                case LEDGER_ENTRY -> ledger(owner, date, ids, includeAmounts, result);
                case TRAVEL_RECORD -> travel(owner, date, ids, includeAmounts, result);
                case PLACE_VISIT -> visits(owner, date, ids, result);
            }
        }
        return result;
    }

    private void events(Long owner, LocalDate date, List<Long> ids, List<ContextItem> result) {
        for (Object[] row : query("select e.id, e.title, e.startTime, e.allDay from CalendarEvent e "
                + "where e.id in :ids and e.owner.id = :owner and e.startDate <= :date and e.endDate >= :date", owner, date, ids)) {
            result.add(new ContextItem(Kind.EVENT, (Long) row[0], (LocalTime) row[2], Boolean.TRUE.equals(row[3]),
                    (String) row[1], null, null, null));
        }
    }

    private void ledger(Long owner, LocalDate date, List<Long> ids, boolean includeAmounts, List<ContextItem> result) {
        for (Object[] row : query("select e.id, e.title, e.entryTime, e.entryType, g.name, e.amount from LedgerEntry e "
                + "left join e.categoryGroup g "
                + "where e.id in :ids and e.owner.id = :owner and e.deletedAt is null and e.entryDate = :date", owner, date, ids)) {
            EntryType type = (EntryType) row[3];
            result.add(new ContextItem(Kind.LEDGER_ENTRY, (Long) row[0], (LocalTime) row[2], false, (String) row[1],
                    type == null ? null : type.name(), (String) row[4],
                    includeAmounts ? won((BigDecimal) row[5]) : null));
        }
    }

    private void travel(Long owner, LocalDate date, List<Long> ids, boolean includeAmounts, List<ContextItem> result) {
        for (Object[] row : query("select r.id, r.title, r.expenseTime, r.placeName, r.amount, r.currencyCode from TravelExpenseRecord r "
                + "where r.id in :ids and r.plan.owner.id = :owner and r.expenseDate = :date", owner, date, ids)) {
            BigDecimal amount = (BigDecimal) row[4];
            String amountText = includeAmounts && amount != null
                    ? amount.stripTrailingZeros().toPlainString() + " " + (row[5] == null ? "" : row[5]) : null;
            result.add(new ContextItem(Kind.TRAVEL_RECORD, (Long) row[0], (LocalTime) row[2], false, (String) row[1],
                    null, (String) row[3], amountText == null ? null : amountText.trim()));
        }
    }

    private void visits(Long owner, LocalDate date, List<Long> ids, List<ContextItem> result) {
        for (Object[] row : query("select v.id, v.title, v.visitTime, v.place.name from PlaceVisit v "
                + "where v.id in :ids and v.ownerId = :owner and v.place.ownerId = :owner and v.visitDate = :date", owner, date, ids)) {
            result.add(new ContextItem(Kind.PLACE_VISIT, (Long) row[0], (LocalTime) row[2], false, (String) row[1],
                    null, (String) row[3], null));
        }
    }

    private List<Object[]> query(String jpql, Long owner, LocalDate date, List<Long> ids) {
        return entities.createQuery(jpql, Object[].class)
                .setParameter("ids", ids)
                .setParameter("owner", owner)
                .setParameter("date", date)
                .getResultList();
    }

    private static String won(BigDecimal amount) {
        if (amount == null) {
            return null;
        }
        NumberFormat format = NumberFormat.getNumberInstance(Locale.KOREA);
        format.setMaximumFractionDigits(0);
        format.setRoundingMode(RoundingMode.HALF_UP);
        return format.format(amount) + "원";
    }
}
