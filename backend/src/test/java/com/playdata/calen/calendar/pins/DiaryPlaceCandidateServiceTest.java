package com.playdata.calen.calendar.pins;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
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
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-pin-candidates;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
@AutoConfigureMockMvc
class DiaryPlaceCandidateServiceTest {
    private static final LocalDate DAY = LocalDate.of(2024, 3, 6);
    private static final String PATH = "/api/integrated-calendar/diary/2024-03-06/places/candidates";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired DiaryPlaceCandidateService service;
    @Autowired AppUserRepository users;
    @Autowired RecordPlaceRepository places;
    @Autowired PlaceVisitRepository visits;
    @Autowired LedgerEntryRepository ledger;
    @Autowired CategoryGroupRepository categories;
    @Autowired PaymentMethodRepository payments;
    @Autowired TravelPlanRepository plans;
    @Autowired TravelExpenseRecordRepository travelRecords;

    private AppUser newUser() { var u = new AppUser(); u.setLoginId("cand-" + UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test"); return users.saveAndFlush(u); }
    private RequestPostProcessor as(AppUser u) { return user(AppUserPrincipal.from(u)); }

    private TravelExpenseRecord travel(AppUser owner, String title, String placeName, LocalDate date, LocalTime time, Double lat, Double lng, String memo) {
        var plan = new TravelPlan(); plan.setOwner(owner); plan.setName("여행"); plans.saveAndFlush(plan);
        var r = new TravelExpenseRecord(); r.setPlan(plan); r.setTitle(title); r.setPlaceName(placeName); r.setCategory("교통"); r.setExpenseDate(date); r.setExpenseTime(time);
        r.setAmount(new BigDecimal("9999")); r.setMemo(memo);
        if (lat != null) { r.setLatitude(BigDecimal.valueOf(lat)); r.setLongitude(BigDecimal.valueOf(lng)); }
        return travelRecords.saveAndFlush(r);
    }
    private LedgerEntry entry(AppUser owner, String title, LocalDate date, LocalTime time, Long travelRecordId, String memo) {
        var category = new CategoryGroup(); category.setOwner(owner); category.setName("식비"); category.setEntryType(EntryType.EXPENSE); categories.saveAndFlush(category);
        var payment = new PaymentMethod(); payment.setOwner(owner); payment.setName("현금"); payment.setKind(PaymentMethodKind.CASH); payments.saveAndFlush(payment);
        var e = new LedgerEntry(); e.setOwner(owner); e.setTitle(title); e.setEntryDate(date); e.setEntryTime(time); e.setAmount(new BigDecimal("7777")); e.setEntryType(EntryType.EXPENSE);
        e.setCategoryGroup(category); e.setPaymentMethod(payment); e.setTravelRecordId(travelRecordId); e.setMemo(memo);
        return ledger.saveAndFlush(e);
    }
    private PlaceVisit visit(AppUser owner, String name, LocalDate date, LocalTime time) {
        var p = new RecordPlace(); p.setOwnerId(owner.getId()); p.setName(name); p.setLatitude(37.55); p.setLongitude(126.91); places.saveAndFlush(p);
        var v = new PlaceVisit(); v.setOwnerId(owner.getId()); v.setPlace(p); v.setTitle("방문 제목"); v.setVisitDate(date); v.setVisitTime(time); v.setMemo("방문 메모 비밀");
        return visits.saveAndFlush(v);
    }

    @Test void returnsOnlyLocatedRecordsOfTheOwnerAndDate() throws Exception {
        var a = newUser(); var b = newUser();
        var located = travel(a, "서울 이동", "서울 장소", DAY, LocalTime.of(10, 30), 37.5, 127.0, "여행 메모 비밀");
        travel(a, "좌표 없음", null, DAY, null, null, null, null);
        travel(a, "다른 날", "다른 장소", DAY.plusDays(1), null, 37.1, 127.1, null);
        travel(b, "남의 여행", "남의 장소", DAY, null, 37.2, 127.2, null);
        visit(a, "동네 공원", DAY, null);
        visit(a, "어제 공원", DAY.minusDays(1), null);
        visit(b, "남의 공원", DAY, null);
        var viaTravel = travel(a, "메가박스 결제", null, DAY.minusDays(30), null, 37.5568, 126.9224, null);
        var linked = entry(a, "메가박스 홍대점", DAY, LocalTime.of(14, 20), viaTravel.getId(), "가계부 메모 비밀");
        entry(a, "위치 없는 결제", DAY, LocalTime.of(9, 0), null, null);
        entry(a, "같은 여행 결제", DAY, LocalTime.of(10, 31), located.getId(), null);
        entry(b, "남의 결제", DAY, null, viaTravel.getId(), null);

        String body = mvc.perform(get(PATH).with(as(a))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store"))).andReturn().getResponse().getContentAsString();
        JsonNode list = json.readTree(body);
        assertThat(list.isArray()).isTrue();
        assertThat(list).hasSize(3);
        assertThat(list.get(0).path("key").asText()).isEqualTo("TRAVEL_RECORD:" + located.getId());
        assertThat(list.get(0).path("name").asText()).isEqualTo("서울 장소");
        assertThat(list.get(0).path("time").asText()).isEqualTo("10:30");
        assertThat(list.get(0).path("lat").asDouble()).isEqualTo(37.5);
        assertThat(list.get(1).path("key").asText()).isEqualTo("LEDGER_ENTRY:" + linked.getId());
        assertThat(list.get(1).path("time").asText()).isEqualTo("14:20");
        assertThat(list.get(1).path("lng").asDouble()).isEqualTo(126.9224);
        assertThat(list.get(1).path("inPlaceRecords").asBoolean()).isFalse();
        assertThat(list.get(2).path("kind").asText()).isEqualTo("PLACE_VISIT");
        assertThat(list.get(2).path("name").asText()).isEqualTo("동네 공원");
        assertThat(list.get(2).path("time").isNull()).isTrue();
        assertThat(list.get(2).path("inPlaceRecords").asBoolean()).isTrue();
        assertThat(list.get(2).path("placeId").isNumber()).isTrue();
        assertThat(body).doesNotContain("메모").doesNotContain("9999").doesNotContain("7777").doesNotContain("남의");
        assertThat(body).doesNotContain("memo").doesNotContain("amount");
    }

    @Test void marksImportedTravelAsInPlaceRecords() throws Exception {
        var a = newUser();
        var r = travel(a, "여행", "서울 장소", DAY, LocalTime.of(8, 0), 37.5, 127.0, null);
        var p = new RecordPlace(); p.setOwnerId(a.getId()); p.setName("서울 장소"); p.setLatitude(37.5); p.setLongitude(127.0); p.setSourceTravelRecordId(r.getId()); places.saveAndFlush(p);
        var list = json.readTree(mvc.perform(get(PATH).with(as(a))).andReturn().getResponse().getContentAsString());
        assertThat(list.get(0).path("inPlaceRecords").asBoolean()).isTrue();
        assertThat(list.get(0).path("placeId").asLong()).isEqualTo(p.getId());
    }

    @Test void capsAtFiftyCandidates() {
        var a = newUser();
        for (int i = 0; i < 55; i++) visit(a, "장소 " + i, DAY, LocalTime.of(8, i % 60));
        assertThat(service.candidates(a.getId(), DAY)).hasSize(50);
    }

    @Test void emptyDayIsAnEmptyArray() throws Exception {
        mvc.perform(get(PATH).with(as(newUser()))).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
    }

    @Test void requiresLoginAndRejectsBadDates() throws Exception {
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/integrated-calendar/diary/not-a-date/places/candidates").with(as(newUser()))).andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store"))).andExpect(jsonPath("$.status").value(400));
    }
}
