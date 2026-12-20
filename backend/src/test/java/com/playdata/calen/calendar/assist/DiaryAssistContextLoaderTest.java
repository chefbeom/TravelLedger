package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.calendar.CalendarEvent;
import com.playdata.calen.calendar.CalendarEventRepository;
import com.playdata.calen.calendar.assist.DiaryAssistContextLoader.ContextItem;
import com.playdata.calen.calendar.assist.DiaryAssistInput.Item;
import com.playdata.calen.calendar.assist.DiaryAssistInput.Kind;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.repository.*;
import com.playdata.calen.recordmap.domain.PlaceVisit;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.repository.PlaceVisitRepository;
import com.playdata.calen.recordmap.repository.RecordPlaceRepository;
import com.playdata.calen.travel.domain.TravelExpenseRecord;
import com.playdata.calen.travel.domain.TravelPlan;
import com.playdata.calen.travel.repository.TravelExpenseRecordRepository;
import com.playdata.calen.travel.repository.TravelPlanRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-assist-loader;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
class DiaryAssistContextLoaderTest {
    private static final LocalDate DAY = LocalDate.of(2024, 3, 1);

    @Autowired DiaryAssistContextLoader loader;
    @Autowired AppUserRepository users;
    @Autowired CalendarEventRepository events;
    @Autowired RecordPlaceRepository places;
    @Autowired PlaceVisitRepository visits;
    @Autowired LedgerEntryRepository ledger;
    @Autowired CategoryGroupRepository categories;
    @Autowired PaymentMethodRepository payments;
    @Autowired TravelPlanRepository plans;
    @Autowired TravelExpenseRecordRepository travelRecords;

    private AppUser newUser() {
        var u = new AppUser(); u.setLoginId("assist-" + UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test");
        return users.saveAndFlush(u);
    }

    private CalendarEvent event(AppUser owner, String title, LocalDate start, LocalDate end, LocalTime time, boolean allDay, String memo) {
        var e = new CalendarEvent(); e.setOwner(owner); e.setTitle(title); e.setStartDate(start); e.setEndDate(end);
        e.setStartTime(time); e.setAllDay(allDay); e.setMemo(memo);
        return events.saveAndFlush(e);
    }

    private LedgerEntry entry(AppUser owner, String title, LocalDate date, String memo) {
        var category = new CategoryGroup(); category.setOwner(owner); category.setName("식비"); category.setEntryType(EntryType.EXPENSE); categories.saveAndFlush(category);
        var payment = new PaymentMethod(); payment.setOwner(owner); payment.setName("현금"); payment.setKind(PaymentMethodKind.CASH); payments.saveAndFlush(payment);
        var entry = new LedgerEntry(); entry.setOwner(owner); entry.setTitle(title); entry.setEntryDate(date); entry.setEntryTime(LocalTime.of(8, 30));
        entry.setAmount(new BigDecimal("4500")); entry.setEntryType(EntryType.EXPENSE); entry.setCategoryGroup(category); entry.setPaymentMethod(payment); entry.setMemo(memo);
        return ledger.saveAndFlush(entry);
    }

    private PlaceVisit visit(AppUser owner, String place, String title, LocalDate date, String memo) {
        var p = new RecordPlace(); p.setOwnerId(owner.getId()); p.setName(place); p.setLatitude(37.0); p.setLongitude(127.0); places.saveAndFlush(p);
        var v = new PlaceVisit(); v.setOwnerId(owner.getId()); v.setPlace(p); v.setTitle(title); v.setVisitDate(date); v.setVisitTime(LocalTime.of(10, 0)); v.setMemo(memo);
        return visits.saveAndFlush(v);
    }

    private TravelExpenseRecord travel(AppUser owner, String title, LocalDate date, String memo) {
        var plan = new TravelPlan(); plan.setOwner(owner); plan.setName("여행"); plans.saveAndFlush(plan);
        var r = new TravelExpenseRecord(); r.setPlan(plan); r.setTitle(title); r.setCategory("교통"); r.setExpenseDate(date); r.setAmount(new BigDecimal("12000.50")); r.setCurrencyCode("KRW"); r.setPlaceName("서울역"); r.setMemo(memo);
        return travelRecords.saveAndFlush(r);
    }

    @Test
    void dropsOtherOwnersAndOtherDates() {
        var a = newUser(); var b = newUser();
        var mine = event(a, "내 회의", DAY, DAY, LocalTime.of(9, 0), false, null);
        var theirs = event(b, "남의 회의", DAY, DAY, LocalTime.of(9, 0), false, null);
        var otherDay = event(a, "다른 날 회의", DAY.plusDays(1), DAY.plusDays(1), LocalTime.of(9, 0), false, null);
        var foreignEntry = entry(b, "남의 지출", DAY, null);
        var wrongDayVisit = visit(a, "공원", "다른 날 방문", DAY.minusDays(1), null);
        var foreignTravel = travel(b, "남의 여행", DAY, null);
        List<Item> picked = List.of(new Item(Kind.EVENT, mine.getId()), new Item(Kind.EVENT, theirs.getId()), new Item(Kind.EVENT, otherDay.getId()),
                new Item(Kind.LEDGER_ENTRY, foreignEntry.getId()), new Item(Kind.PLACE_VISIT, wrongDayVisit.getId()), new Item(Kind.TRAVEL_RECORD, foreignTravel.getId()));
        List<ContextItem> loaded = loader.load(a.getId(), DAY, picked, true);
        assertThat(loaded).extracting(ContextItem::title).containsExactly("내 회의");
    }

    @Test
    void loadsAllFourKindsForTheOwnerAndDate() {
        var a = newUser();
        var e = event(a, "회의", DAY, DAY, LocalTime.of(9, 0), false, null);
        var l = entry(a, "아침 커피", DAY, null);
        var v = visit(a, "동네 빵집", "빵 사기", DAY, null);
        var t = travel(a, "기차", DAY, null);
        List<ContextItem> loaded = loader.load(a.getId(), DAY, List.of(new Item(Kind.EVENT, e.getId()), new Item(Kind.LEDGER_ENTRY, l.getId()),
                new Item(Kind.PLACE_VISIT, v.getId()), new Item(Kind.TRAVEL_RECORD, t.getId())), false);
        assertThat(loaded).hasSize(4);
        assertThat(loaded).filteredOn(i -> i.kind() == Kind.LEDGER_ENTRY).singleElement().satisfies(i -> {
            assertThat(i.extra()).isEqualTo("식비");
            assertThat(i.subtype()).isEqualTo("EXPENSE");
            assertThat(i.time()).isEqualTo(LocalTime.of(8, 30));
        });
        assertThat(loaded).filteredOn(i -> i.kind() == Kind.PLACE_VISIT).singleElement().satisfies(i -> assertThat(i.extra()).isEqualTo("동네 빵집"));
    }

    @Test
    void excludesDeletedLedgerEntries() {
        var a = newUser();
        var l = entry(a, "삭제됨", DAY, null);
        l.setDeletedAt(LocalDateTime.now()); ledger.saveAndFlush(l);
        assertThat(loader.load(a.getId(), DAY, List.of(new Item(Kind.LEDGER_ENTRY, l.getId())), true)).isEmpty();
    }

    @Test
    void multiDayEventMatchesInnerDate() {
        var a = newUser();
        var trip = event(a, "출장", DAY.minusDays(1), DAY.plusDays(1), null, true, null);
        assertThat(loader.load(a.getId(), DAY, List.of(new Item(Kind.EVENT, trip.getId())), false)).singleElement().satisfies(i -> assertThat(i.allDay()).isTrue());
        assertThat(loader.load(a.getId(), DAY.plusDays(2), List.of(new Item(Kind.EVENT, trip.getId())), false)).isEmpty();
    }

    @Test
    void amountsOnlyWhenIncluded() {
        var a = newUser();
        var l = entry(a, "아침 커피", DAY, null);
        var t = travel(a, "기차", DAY, null);
        List<Item> picked = List.of(new Item(Kind.LEDGER_ENTRY, l.getId()), new Item(Kind.TRAVEL_RECORD, t.getId()));
        assertThat(loader.load(a.getId(), DAY, picked, false)).allSatisfy(i -> assertThat(i.amountText()).isNull());
        List<ContextItem> with = loader.load(a.getId(), DAY, picked, true);
        assertThat(with).filteredOn(i -> i.kind() == Kind.LEDGER_ENTRY).singleElement().satisfies(i -> assertThat(i.amountText()).isEqualTo("4,500원"));
        assertThat(with).filteredOn(i -> i.kind() == Kind.TRAVEL_RECORD).singleElement().satisfies(i -> assertThat(i.amountText()).isEqualTo("12000.5 KRW"));
    }

    @Test
    void neverSelectsMemo() {
        var a = newUser();
        var e = event(a, "회의", DAY, DAY, null, false, "MEMO_SENTINEL");
        var l = entry(a, "커피", DAY, "MEMO_SENTINEL");
        var v = visit(a, "공원", "산책", DAY, "MEMO_SENTINEL");
        var t = travel(a, "기차", DAY, "MEMO_SENTINEL");
        List<ContextItem> loaded = loader.load(a.getId(), DAY, List.of(new Item(Kind.EVENT, e.getId()), new Item(Kind.LEDGER_ENTRY, l.getId()),
                new Item(Kind.PLACE_VISIT, v.getId()), new Item(Kind.TRAVEL_RECORD, t.getId())), true);
        assertThat(loaded).hasSize(4);
        assertThat(loaded.toString()).doesNotContain("MEMO_SENTINEL");
    }
}
