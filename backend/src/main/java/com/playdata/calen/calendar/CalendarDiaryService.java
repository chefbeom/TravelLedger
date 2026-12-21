package com.playdata.calen.calendar;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.calendar.pins.DiaryPin;
import com.playdata.calen.calendar.pins.DiaryPinPolicy;
import com.playdata.calen.calendar.pins.DiaryPinRecords;
import com.playdata.calen.calendar.pins.DiaryPinView;
import com.playdata.calen.calendar.pins.StoredDiaryPin;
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
    private final DiaryPinRecords pinRecords;

    public enum Kind { LEDGER_ENTRY, TRAVEL_RECORD, PLACE_VISIT, DIARY_PIN }
    public record Link(Integer start, Integer end, Kind kind, Long id) { }
    public record Draft(Long version, String text, List<Link> links, List<DiaryPin> pins) {
        public Draft(Long version, String text, List<Link> links) { this(version, text, links, null); }
    }
    public record Preview(Kind kind, Long id, boolean available, String title, BigDecimal amount, String currency, String category) { }
    public record View(LocalDate date, Long version, String text, List<Link> links, List<Preview> previews, LocalDateTime updatedAt, List<DiaryPinView> pins) { }
    private record Key(Kind kind, Long id) { }

    public View get(Long owner, LocalDate date) {
        return diaries.findByOwnerIdAndDate(owner, date).filter(row -> !row.isDeleted()).map(row -> view(owner, row))
                .orElseGet(() -> new View(date, null, "", List.of(), List.of(), null, List.of()));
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
        List<StoredDiaryPin> stored = active ? readPins(existing.get()) : List.of();
        List<StoredDiaryPin> next = draft.pins() == null ? stored : DiaryPinPolicy.normalize(draft.pins());
        DiaryPinPolicy.requirePinLinks(draft.links(), next);
        Set<Key> previous = new HashSet<>();
        if (active) links(existing.get()).forEach(link -> previous.add(new Key(link.kind(), link.id())));
        Map<Key, Preview> previews = previews(owner, draft.links());
        previews.putAll(pinPreviews(draft.links(), next));
        for (Link link : draft.links()) {
            if (!previews.get(new Key(link.kind(), link.id())).available() && !previous.contains(new Key(link.kind(), link.id())))
                throw new BadRequestException("접근할 수 없는 원본 기록입니다.");
        }
        next = pinRecords.applyPlaceRecords(owner, date, next, stored);
        CalendarDiary diary = existing.orElseGet(CalendarDiary::new);
        diary.setOwner(user); diary.setDate(date); diary.setText(draft.text()); diary.setDeleted(false);
        try { diary.setLinksJson(json.writeValueAsString(draft.links())); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Cannot serialize diary links", ex); }
        try { diary.setPinsJson(json.writeValueAsString(next)); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Cannot serialize diary pins", ex); }
        diary.setUpdatedAt(LocalDateTime.now());
        diaries.saveAndFlush(diary);
        return view(diary, draft.links(), previews, pinRecords.describe(owner, date, next));
    }

    @Transactional public void delete(Long owner, LocalDate date, Long version) {
        users.findActiveForPreferenceUpdate(owner).orElseThrow(() -> new NotFoundException("사용자를 찾을 수 없습니다."));
        var diary = diaries.findByOwnerIdAndDate(owner, date).filter(row -> !row.isDeleted()).orElseThrow(PreferenceConflictException::new);
        if (!Objects.equals(diary.getVersion(), version)) throw new PreferenceConflictException();
        // Keep only a version tombstone so stale clients cannot overwrite a later recreation.
        diary.setText(""); diary.setLinksJson("[]"); diary.setPinsJson("[]"); diary.setDeleted(true); diary.setUpdatedAt(LocalDateTime.now());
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

    private List<StoredDiaryPin> readPins(CalendarDiary diary) {
        String stored = diary.getPinsJson();
        if (stored == null || stored.isBlank()) return List.of();
        try { return json.readValue(stored, new TypeReference<List<StoredDiaryPin>>() {}); }
        catch (JsonProcessingException ex) { throw new IllegalStateException("Invalid stored diary pins", ex); }
    }

    private View view(Long owner, CalendarDiary diary) {
        List<Link> links = links(diary);
        List<StoredDiaryPin> pins = readPins(diary);
        Map<Key, Preview> previews = previews(owner, links);
        previews.putAll(pinPreviews(links, pins));
        return view(diary, links, previews, pinRecords.describe(owner, diary.getDate(), pins));
    }

    private View view(CalendarDiary diary, List<Link> links, Map<Key, Preview> previews, List<DiaryPinView> pins) {
        return new View(diary.getDate(), diary.getVersion(), diary.getText(), links,
                links.stream().map(link -> previews.get(new Key(link.kind(), link.id()))).toList(), diary.getUpdatedAt(), pins);
    }

    private static Map<Key, Preview> pinPreviews(List<Link> links, List<StoredDiaryPin> pins) {
        Map<Long, StoredDiaryPin> byId = new HashMap<>();
        pins.forEach(pin -> byId.put(pin.id(), pin));
        Map<Key, Preview> result = new HashMap<>();
        for (Link link : links) {
            if (link.kind() != Kind.DIARY_PIN) continue;
            StoredDiaryPin pin = byId.get(link.id());
            result.put(new Key(Kind.DIARY_PIN, link.id()), pin == null
                    ? new Preview(Kind.DIARY_PIN, link.id(), false, null, null, null, null)
                    : new Preview(Kind.DIARY_PIN, link.id(), true, pin.name(), null, null, "지도 핀"));
        }
        return result;
    }

    private Map<Key, Preview> previews(Long owner, List<Link> links) {
        Map<Key, Preview> result = new HashMap<>();
        for (Kind kind : Kind.values()) {
            if (kind == Kind.DIARY_PIN) continue;
            List<Long> ids = links.stream().filter(link -> link.kind() == kind).map(Link::id).distinct().toList();
            if (ids.isEmpty()) continue;
            ids.forEach(id -> result.put(new Key(kind, id), new Preview(kind, id, false, null, null, null, null)));
            String query = switch (kind) {
                case LEDGER_ENTRY -> "select e.id, e.title, e.amount, e.categoryGroup.name from LedgerEntry e where e.id in :ids and e.owner.id = :owner and e.deletedAt is null";
                case TRAVEL_RECORD -> "select r.id, r.title, r.amount, r.currencyCode, r.category from TravelExpenseRecord r where r.id in :ids and r.plan.owner.id = :owner";
                case PLACE_VISIT -> "select v.id, v.title, v.place.name from PlaceVisit v where v.id in :ids and v.ownerId = :owner and v.place.ownerId = :owner";
                case DIARY_PIN -> throw new IllegalStateException("pin previews are built from pins");
            };
            for (Object[] row : entities.createQuery(query, Object[].class).setParameter("ids", ids).setParameter("owner", owner).getResultList()) {
                Long id = (Long) row[0];
                Preview preview = switch (kind) {
                    case LEDGER_ENTRY -> new Preview(kind, id, true, (String) row[1], (BigDecimal) row[2], "KRW", (String) row[3]);
                    case TRAVEL_RECORD -> new Preview(kind, id, true, (String) row[1], (BigDecimal) row[2], (String) row[3], (String) row[4]);
                    case PLACE_VISIT -> new Preview(kind, id, true, (String) row[1], null, null, (String) row[2]);
                    case DIARY_PIN -> throw new IllegalStateException("pin previews are built from pins");
                };
                result.put(new Key(kind, id), preview);
            }
        }
        return result;
    }
}
