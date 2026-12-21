package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.calendar.assist.DiaryPlaceContextLoader.Context;
import com.playdata.calen.calendar.assist.DiaryPlaceContextLoader.DayRecord;
import com.playdata.calen.calendar.assist.DiaryPlaceContextLoader.LedgerLine;
import com.playdata.calen.calendar.assist.DiaryPlaceSuggestionMerger.MergedPlace;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.repository.RecordPlaceRepository;
import com.playdata.calen.travel.domain.TravelExpenseRecord;
import com.playdata.calen.travel.domain.TravelPlan;
import com.playdata.calen.travel.repository.TravelExpenseRecordRepository;
import com.playdata.calen.travel.repository.TravelPlanRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-place-resolver;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
class DiaryPlaceResolverTest {
    private static final LocalDate DAY = LocalDate.of(2024, 3, 1);
    private static final Context EMPTY = new Context(List.of(), List.of());

    @Autowired DiaryPlaceResolver resolver;
    @Autowired AppUserRepository users;
    @Autowired RecordPlaceRepository places;
    @Autowired TravelPlanRepository plans;
    @Autowired TravelExpenseRecordRepository travelRecords;

    private AppUser newUser() { var u = new AppUser(); u.setLoginId("rs-" + UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test"); return users.saveAndFlush(u); }
    private RecordPlace place(AppUser owner, String name, double lat, double lng, String region) {
        var p = new RecordPlace(); p.setOwnerId(owner.getId()); p.setName(name); p.setLatitude(lat); p.setLongitude(lng); p.setRegion(region); return places.saveAndFlush(p);
    }
    private TravelExpenseRecord travel(AppUser owner, String title, String placeName, Double lat, Double lng) {
        var plan = new TravelPlan(); plan.setOwner(owner); plan.setName("여행"); plans.saveAndFlush(plan);
        var r = new TravelExpenseRecord(); r.setPlan(plan); r.setTitle(title); r.setPlaceName(placeName); r.setCategory("교통"); r.setExpenseDate(DAY); r.setAmount(BigDecimal.TEN);
        if (lat != null) { r.setLatitude(BigDecimal.valueOf(lat)); r.setLongitude(BigDecimal.valueOf(lng)); }
        return travelRecords.saveAndFlush(r);
    }
    private static MergedPlace merged(String name, Long... ledgerIds) { return new MergedPlace("s1", name, null, List.of(ledgerIds)); }
    private DiaryPlaceResolver.Resolution one(AppUser owner, MergedPlace place, Context context) {
        return resolver.resolve(owner.getId(), DAY, List.of(place), context).get(0);
    }

    @Test void ledgerTravelWinsOverEverythingElse() {
        var a = newUser();
        var record = travel(a, "결제", "메가박스 홍대점", 37.5568, 126.9224);
        place(a, "메가박스 홍대점", 37.0, 127.0, null);
        var context = new Context(List.of(new LedgerLine(12L, null, "메가박스 홍대점", "문화", record.getId())),
                List.of(new DayRecord("PLACE_VISIT", 5L, "메가박스 홍대", 36.0, 126.0)));
        var resolution = one(a, merged("메가박스 홍대", 12L), context);
        assertThat(resolution.location().matchedBy()).isEqualTo("LEDGER_TRAVEL");
        assertThat(resolution.location().lat()).isEqualTo(37.5568);
        assertThat(resolution.location().sourceKind()).isEqualTo("TRAVEL_RECORD");
        assertThat(resolution.location().sourceId()).isEqualTo(record.getId());
        assertThat(resolution.location().label()).isEqualTo("메가박스 홍대점");
        assertThat(resolution.alternatives()).isEmpty();
    }

    @Test void ledgerTravelOfAnotherOwnerOrWithoutCoordinatesIsSkipped() {
        var a = newUser(); var b = newUser();
        var theirs = travel(b, "남의 결제", "남의 장소", 37.1, 127.1);
        var unlocated = travel(a, "좌표 없음", null, null, null);
        var context = new Context(List.of(new LedgerLine(1L, null, "x", null, theirs.getId()), new LedgerLine(2L, null, "y", null, unlocated.getId())), List.of());
        var resolution = one(a, merged("남의 장소", 1L, 2L), context);
        assertThat(resolution.location()).isNull();
    }

    @Test void dayRecordMatchesBySimilarName() {
        var a = newUser();
        var context = new Context(List.of(), List.of(new DayRecord("TRAVEL_RECORD", 9L, "서울 동네 빵집 본점", 37.3, 127.3)));
        var resolution = one(a, merged("동네 빵집"), context);
        assertThat(resolution.location().matchedBy()).isEqualTo("DAY_RECORD");
        assertThat(resolution.location().sourceKind()).isEqualTo("TRAVEL_RECORD");
        assertThat(resolution.location().sourceId()).isEqualTo(9L);
        assertThat(resolution.location().lng()).isEqualTo(127.3);
    }

    @Test void singleMyPlaceResolves() {
        var a = newUser();
        var p = place(a, "메가박스 홍대점", 37.5568, 126.9224, "마포구");
        var resolution = one(a, merged("메가박스 홍대"), EMPTY);
        assertThat(resolution.location().matchedBy()).isEqualTo("MY_PLACE");
        assertThat(resolution.location().sourceKind()).isEqualTo("RECORD_PLACE");
        assertThat(resolution.location().sourceId()).isEqualTo(p.getId());
        assertThat(resolution.location().label()).isEqualTo("메가박스 홍대점");
    }

    @Test void twoFarPlacesBecomeAlternativesNewestFirst() {
        var a = newUser();
        var older = place(a, "동네 빵집", 37.60, 126.90, "은평구");
        var newer = place(a, "동네빵집", 37.55, 126.95, "마포구");
        var resolution = one(a, merged("동네 빵집"), EMPTY);
        assertThat(resolution.location()).isNull();
        assertThat(resolution.alternatives()).hasSize(2);
        assertThat(resolution.alternatives().get(0).sourceId()).isEqualTo(newer.getId());
        assertThat(resolution.alternatives().get(0).region()).isEqualTo("마포구");
        assertThat(resolution.alternatives().get(1).sourceId()).isEqualTo(older.getId());
        assertThat(resolution.alternatives().get(0).sourceKind()).isEqualTo("RECORD_PLACE");
        assertThat(resolution.alternatives()).allSatisfy(alternative -> assertThat(alternative.origin()).isEqualTo("MY_PLACE"));
    }

    @Test void fourPlacesKeepTheThreeMostRecent() {
        var a = newUser();
        for (int i = 0; i < 4; i++) place(a, "동네 빵집", 37.0 + i * 0.1, 127.0, "구" + i);
        var resolution = one(a, merged("동네 빵집"), EMPTY);
        assertThat(resolution.location()).isNull();
        assertThat(resolution.alternatives()).hasSize(3);
    }

    @Test void sameNamePlacesWithinThreeHundredMetersCountAsOne() {
        var a = newUser();
        place(a, "동네 빵집", 37.5000, 127.0, null);
        var newest = place(a, "동네 빵집", 37.5020, 127.0, null); // about 220 m
        var resolution = one(a, merged("동네 빵집"), EMPTY);
        assertThat(resolution.alternatives()).isEmpty();
        assertThat(resolution.location().sourceId()).isEqualTo(newest.getId());
    }

    @Test void ignoresOtherOwnersPlaces() {
        var a = newUser(); var b = newUser();
        place(b, "메가박스 홍대점", 37.5568, 126.9224, null);
        var resolution = one(a, merged("메가박스 홍대"), EMPTY);
        assertThat(resolution.location()).isNull();
        assertThat(resolution.alternatives()).isEmpty();
    }

    @Test void likeWildcardsInNamesAreEscaped() {
        var a = newUser();
        place(a, "영화관 A", 37.5, 127.0, null);
        // "%%" must not behave as a wildcard that would match every place of the owner
        assertThat(one(a, merged("%%"), EMPTY).location()).isNull();
        place(a, "100%할인 마트", 37.4, 127.0, null);
        assertThat(one(a, merged("100%할인 마트"), EMPTY).location().matchedBy()).isEqualTo("MY_PLACE");
        assertThat(one(a, merged("_____"), EMPTY).location()).isNull();
    }

    @Test void unknownNameHasNoLocation() {
        var a = newUser();
        place(a, "동네 빵집", 37.5, 127.0, null);
        var resolution = one(a, merged("망원 한강공원"), EMPTY);
        assertThat(resolution.location()).isNull();
        assertThat(resolution.alternatives()).isEmpty();
    }
}
