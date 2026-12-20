package com.playdata.calen.calendar;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.NotFoundException;
import com.playdata.calen.common.exception.PreferenceConflictException;
import jakarta.persistence.EntityManager;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service @RequiredArgsConstructor @Transactional(readOnly = true)
public class CalendarDiaryService {
    private final CalendarDiaryRepository diaries;
    private final AppUserRepository users;
    private final EntityManager entities;
    private final ObjectMapper json;

    public enum Kind { LEDGER_ENTRY, TRAVEL_RECORD, PLACE_VISIT }
    public record Link(Integer start, Integer end, Kind kind, Long id) { }
    public record Draft(Long version, String text, List<Link> links) { }
    public record Preview(Kind kind, Long id, boolean available, String title, BigDecimal amount, String currency, String category) { }
    public record View(LocalDate date, Long version, String text, List<Link> links, List<Preview> previews, LocalDateTime updatedAt) { }
    private record Key(Kind kind, Long id) { }

    public View get(Long owner, LocalDate date) {
        return diaries.findByOwnerIdAndDate(owner, date).filter(row -> !row.isDeleted()).map(row -> view(owner, row))
                .orElseGet(() -> new View(date, null, "", List.of(), List.of(), null));
    }

    public List<LocalDate> dates(Long owner, LocalDate from, LocalDate to) {
        if (from == null || to == null || to.isBefore(from) || ChronoUnit.DAYS.between(from, to) > 400)
            throw new BadRequestException("조회 날짜 범위를 확인해 주세요.");
        return diaries.dates(owner, from, to);
    }

    @Transactional public View put(Long owner, LocalDate date, Draft draft) {
        validate(draft);
        var user = users.findActiveForPreferenceUpdate(owner).orElseThrow(() -> new NotFoundException("사용자를 찾을 수 없습니다."));
        var existing = diaries.findByOwnerIdAndDate(owner, date);
        boolean active = existing.isPresent() && !existing.get().isDeleted();
        if (!active ? draft.version() != null : !Objects.equals(existing.get().getVersion(), draft.version()))
            throw new PreferenceConflictException();
        Set<Key> previous = new HashSet<>();
        if (active) links(existing.get()).forEach(link -> previous.add(new Key(link.kind(), link.id())));
        Map<Key, Preview> previews = previews(owner, draft.links());
        for (Link link : draft.links()) {
            if (!previews.get(new Key(link.kind(), link.id())).available() && !previous.contains(new Key(link.kind(), link.id())))
                throw new BadRequestException("접근할 수 없는 원본 기록입니다.");
        }
        CalendarDiary diary = existing.orElseGet(CalendarDiary::new);
        diary.setOwner(user); diary.setDate(date); diary.setText(draft.text()); diary.setDeleted(false);
        try { diary.setLinksJson(json.writeValueAsString(draft.links())); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Cannot serialize diary links", ex); }
        diary.setUpdatedAt(LocalDateTime.now());
        diaries.saveAndFlush(diary);
        return view(diary, draft.links(), previews);
    }

    @Transactional public void delete(Long owner, LocalDate date, Long version) {
        users.findActiveForPreferenceUpdate(owner).orElseThrow(() -> new NotFoundException("사용자를 찾을 수 없습니다."));
        var diary = diaries.findByOwnerIdAndDate(owner, date).filter(row -> !row.isDeleted()).orElseThrow(PreferenceConflictException::new);
        if (!Objects.equals(diary.getVersion(), version)) throw new PreferenceConflictException();
        // Keep only a version tombstone so stale clients cannot overwrite a later recreation.
        diary.setText(""); diary.setLinksJson("[]"); diary.setDeleted(true); diary.setUpdatedAt(LocalDateTime.now());
        diaries.saveAndFlush(diary);
    }

    static void validate(Draft draft) {
        if (draft == null || draft.text() == null || draft.text().length() > 16000 || draft.links() == null || draft.links().size() > 100)
            throw new BadRequestException("일기 내용과 연결 기록을 확인해 주세요.");
        Set<Key> keys = new HashSet<>();
        List<Link> ordered = new ArrayList<>(draft.links());
        for (Link link : ordered) {
            if (link == null || link.start() == null || link.end() == null || link.kind() == null || link.id() == null || link.id() <= 0
                    || link.start() < 0 || link.end() <= link.start() || link.end() > draft.text().length()
                    || splitsSurrogate(draft.text(), link.start()) || splitsSurrogate(draft.text(), link.end())
                    || !keys.add(new Key(link.kind(), link.id())))
                throw new BadRequestException("일기 연결 범위 또는 원본을 확인해 주세요.");
        }
        ordered.sort(Comparator.comparing(Link::start));
        for (int i = 1; i < ordered.size(); i++)
            if (ordered.get(i).start() < ordered.get(i - 1).end()) throw new BadRequestException("일기 연결 범위가 겹칩니다.");
    }

    private static boolean splitsSurrogate(String text, int position) {
        return position > 0 && position < text.length() && Character.isHighSurrogate(text.charAt(position - 1)) && Character.isLowSurrogate(text.charAt(position));
    }

    private List<Link> links(CalendarDiary diary) {
        try { return json.readValue(diary.getLinksJson(), new TypeReference<List<Link>>() {}); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Invalid stored diary links", ex); }
    }

    private View view(Long owner, CalendarDiary diary) {
        List<Link> links = links(diary);
        return view(diary, links, previews(owner, links));
    }

    private View view(CalendarDiary diary, List<Link> links, Map<Key, Preview> previews) {
        return new View(diary.getDate(), diary.getVersion(), diary.getText(), links,
                links.stream().map(link -> previews.get(new Key(link.kind(), link.id()))).toList(), diary.getUpdatedAt());
    }

    private Map<Key, Preview> previews(Long owner, List<Link> links) {
        Map<Key, Preview> result = new HashMap<>();
        for (Kind kind : Kind.values()) {
            List<Long> ids = links.stream().filter(link -> link.kind() == kind).map(Link::id).distinct().toList();
            if (ids.isEmpty()) continue;
            ids.forEach(id -> result.put(new Key(kind, id), new Preview(kind, id, false, null, null, null, null)));
            String query = switch (kind) {
                case LEDGER_ENTRY -> "select e.id, e.title, e.amount, e.categoryGroup.name from LedgerEntry e where e.id in :ids and e.owner.id = :owner and e.deletedAt is null";
                case TRAVEL_RECORD -> "select r.id, r.title, r.amount, r.currencyCode, r.category from TravelExpenseRecord r where r.id in :ids and r.plan.owner.id = :owner";
                case PLACE_VISIT -> "select v.id, v.title, v.place.name from PlaceVisit v where v.id in :ids and v.ownerId = :owner and v.place.ownerId = :owner";
            };
            for (Object[] row : entities.createQuery(query, Object[].class).setParameter("ids", ids).setParameter("owner", owner).getResultList()) {
                Long id = (Long) row[0];
                Preview preview = switch (kind) {
                    case LEDGER_ENTRY -> new Preview(kind, id, true, (String) row[1], (BigDecimal) row[2], "KRW", (String) row[3]);
                    case TRAVEL_RECORD -> new Preview(kind, id, true, (String) row[1], (BigDecimal) row[2], (String) row[3], (String) row[4]);
                    case PLACE_VISIT -> new Preview(kind, id, true, (String) row[1], null, null, (String) row[2]);
                };
                result.put(new Key(kind, id), preview);
            }
        }
        return result;
    }
}
