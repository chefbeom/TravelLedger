package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.calendar.assist.DiaryPlaceContextLoader.Context;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.repository.*;
import com.playdata.calen.recordmap.domain.PlaceVisit;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.repository.PlaceVisitRepository;
import com.playdata.calen.recordmap.repository.RecordPlaceRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-place-loader;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
class DiaryPlaceContextLoaderTest {
    private static final LocalDate DAY = LocalDate.of(2024, 3, 1);

    @Autowired DiaryPlaceContextLoader loader;
    @Autowired AppUserRepository users;
    @Autowired LedgerEntryRepository ledger;
    @Autowired CategoryGroupRepository categories;
    @Autowired PaymentMethodRepository payments;
    @Autowired RecordPlaceRepository places;
    @Autowired PlaceVisitRepository visits;

    private AppUser newUser() { var u = new AppUser(); u.setLoginId("pl-" + UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test"); return users.saveAndFlush(u); }

    private LedgerEntry entry(AppUser owner, String title, LocalDate date, LocalTime time, EntryType type) {
        var category = new CategoryGroup(); category.setOwner(owner); category.setName("식비"); category.setEntryType(type); categories.saveAndFlush(category);
        var payment = new PaymentMethod(); payment.setOwner(owner); payment.setName("현금"); payment.setKind(PaymentMethodKind.CASH); payments.saveAndFlush(payment);
        var e = new LedgerEntry(); e.setOwner(owner); e.setTitle(title); e.setEntryDate(date); e.setEntryTime(time); e.setAmount(new BigDecimal("4500")); e.setEntryType(type);
        e.setCategoryGroup(category); e.setPaymentMethod(payment); e.setMemo("비밀 메모");
        return ledger.saveAndFlush(e);
    }

    @Test void dropsOtherOwnersOtherDatesAndNonExpenses() {
        var a = newUser(); var b = newUser();
        var keep = entry(a, "메가박스 홍대점", DAY, LocalTime.of(14, 20), EntryType.EXPENSE);
        var early = entry(a, "동네빵집", DAY, LocalTime.of(8, 10), EntryType.EXPENSE);
        var untimed = entry(a, "시간 없음", DAY, null, EntryType.EXPENSE);
        entry(a, "월급", DAY, LocalTime.of(9, 0), EntryType.INCOME);
        entry(a, "어제", DAY.minusDays(1), null, EntryType.EXPENSE);
        entry(b, "남의 지출", DAY, null, EntryType.EXPENSE);
        var cancelled = entry(a, "취소됨", DAY, null, EntryType.EXPENSE); cancelled.setCancelledAt(LocalDateTime.now()); ledger.saveAndFlush(cancelled);
        var adjusted = entry(a, "조정", DAY, null, EntryType.EXPENSE); adjusted.setAdjustmentType(LedgerAdjustmentType.values()[0]); ledger.saveAndFlush(adjusted);
        var deleted = entry(a, "삭제됨", DAY, null, EntryType.EXPENSE); deleted.setDeletedAt(LocalDateTime.now()); ledger.saveAndFlush(deleted);

        Context context = loader.load(a.getId(), DAY, true);
        assertThat(context.ledger()).extracting(l -> l.id()).containsExactly(early.getId(), keep.getId(), untimed.getId());
        assertThat(context.ledger().get(1).title()).isEqualTo("메가박스 홍대점");
        assertThat(context.ledger().get(1).category()).isEqualTo("식비");
        assertThat(loader.load(a.getId(), DAY, false).ledger()).isEmpty();
    }

    @Test void capsAtFortyLines() {
        var a = newUser();
        for (int i = 0; i < 45; i++) entry(a, "가게" + i, DAY, LocalTime.of(8, i), EntryType.EXPENSE);
        assertThat(loader.load(a.getId(), DAY, true).ledger()).hasSize(40);
    }

    @Test void loadsOnlyOwnLocatedDayRecords() {
        var a = newUser(); var b = newUser();
        var p = new RecordPlace(); p.setOwnerId(a.getId()); p.setName("동네 공원"); p.setLatitude(37.5); p.setLongitude(127.0); places.saveAndFlush(p);
        var v = new PlaceVisit(); v.setOwnerId(a.getId()); v.setPlace(p); v.setTitle("산책"); v.setVisitDate(DAY); visits.saveAndFlush(v);
        var other = new RecordPlace(); other.setOwnerId(b.getId()); other.setName("남의 공원"); other.setLatitude(37.6); other.setLongitude(127.1); places.saveAndFlush(other);
        var ov = new PlaceVisit(); ov.setOwnerId(b.getId()); ov.setPlace(other); ov.setTitle("남의 산책"); ov.setVisitDate(DAY); visits.saveAndFlush(ov);
        Context context = loader.load(a.getId(), DAY, false);
        assertThat(context.dayRecords()).hasSize(1);
        assertThat(context.dayRecords().get(0).name()).isEqualTo("동네 공원");
        assertThat(context.dayRecords().get(0).kind()).isEqualTo("PLACE_VISIT");
        assertThat(loader.load(a.getId(), DAY.plusDays(1), false).dayRecords()).isEmpty();
        assertThat(loader.load(null, DAY, true)).isEqualTo(new Context(List.of(), List.of()));
    }

    @Test void neverSelectsAmountsOrMemos() throws Exception {
        // The only things that can leave this class are the record components, and none is an amount, memo or payment method.
        assertThat(DiaryPlaceContextLoader.LedgerLine.class.getRecordComponents()).extracting(c -> c.getName())
                .containsExactly("id", "time", "title", "category", "travelRecordId");
        assertThat(DiaryPlaceContextLoader.DayRecord.class.getRecordComponents()).extracting(c -> c.getName())
                .containsExactly("kind", "id", "name", "lat", "lng");
        String source = java.nio.file.Files.readString(java.nio.file.Path.of("src/main/java/com/playdata/calen/calendar/assist/DiaryPlaceContextLoader.java"));
        String queries = source.substring(source.indexOf("createQuery"), source.indexOf("setParameter"));
        assertThat(queries).doesNotContain("e.amount").doesNotContain("memo").doesNotContain("paymentMethod");
        String candidates = java.nio.file.Files.readString(java.nio.file.Path.of("src/main/java/com/playdata/calen/calendar/pins/DiaryPlaceCandidateService.java"));
        assertThat(candidates).doesNotContain(".memo").doesNotContain(".amount").doesNotContain("paymentMethod");
    }
}
