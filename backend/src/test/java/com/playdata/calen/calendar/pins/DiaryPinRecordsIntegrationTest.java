package com.playdata.calen.calendar.pins;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.recordmap.domain.PlaceVisit;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.repository.PlaceVisitRepository;
import com.playdata.calen.recordmap.repository.RecordPlaceRepository;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-pins-test;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
@AutoConfigureMockMvc
class DiaryPinRecordsIntegrationTest {
    private static final String DAY = "2024-03-05";
    private static final String PATH = "/api/integrated-calendar/diary/" + DAY;
    private static final double LAT = 37.5568, LNG = 126.9224;

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired AppUserRepository users;
    @Autowired RecordPlaceRepository places;
    @Autowired PlaceVisitRepository visits;

    private AppUser newUser() { var u = new AppUser(); u.setLoginId("pins-" + UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test"); return users.saveAndFlush(u); }
    private RequestPostProcessor as(AppUser u) { return user(AppUserPrincipal.from(u)); }

    private Map<String, Object> pin(long id, String name, double lat, double lng) {
        Map<String, Object> pin = new LinkedHashMap<>();
        pin.put("id", id); pin.put("name", name); pin.put("lat", lat); pin.put("lng", lng);
        return pin;
    }
    private Map<String, Object> savePin(long id, String name, double lat, double lng) {
        var pin = pin(id, name, lat, lng); pin.put("saveToPlace", true); return pin;
    }
    private Map<String, Object> body(Long version, String text, List<?> links, List<?> pins) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("version", version); body.put("text", text); body.put("links", links);
        if (pins != null) body.put("pins", pins);
        return body;
    }
    private ResultActions send(AppUser u, Map<String, Object> body) throws Exception {
        return mvc.perform(put(PATH).with(as(u)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)));
    }
    private JsonNode putOk(AppUser u, Map<String, Object> body) throws Exception {
        return json.readTree(send(u, body).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }
    private JsonNode read(AppUser u) throws Exception {
        return json.readTree(mvc.perform(get(PATH).with(as(u))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }
    private RecordPlace place(AppUser owner, String name, double lat, double lng) {
        var p = new RecordPlace(); p.setOwnerId(owner.getId()); p.setName(name); p.setLatitude(lat); p.setLongitude(lng); return places.saveAndFlush(p);
    }
    private PlaceVisit visit(AppUser owner, RecordPlace place, String title, LocalDate date) {
        var v = new PlaceVisit(); v.setOwnerId(owner.getId()); v.setPlace(place); v.setTitle(title); v.setVisitDate(date); return visits.saveAndFlush(v);
    }
    private List<RecordPlace> placesOf(AppUser owner) { return places.findAll().stream().filter(p -> owner.getId().equals(p.getOwnerId())).toList(); }
    private List<PlaceVisit> visitsOf(AppUser owner) { return visits.findAll().stream().filter(v -> owner.getId().equals(v.getOwnerId())).toList(); }
    private static long version(JsonNode view) { return view.path("version").asLong(); }

    @Test void savesPinsAndReturnsThemWithNoneState() throws Exception {
        var a = newUser();
        var saved = putOk(a, body(null, "빵집", List.of(), List.of(pin(11, "동네 빵집", 37.12345678, 127.1))));
        assertThat(saved.path("pins")).hasSize(1);
        var pin = saved.path("pins").get(0);
        assertThat(pin.path("id").asLong()).isEqualTo(11);
        assertThat(pin.path("lat").asDouble()).isEqualTo(37.123457);
        assertThat(pin.path("source").asText()).isEqualTo("MANUAL");
        assertThat(pin.path("saveToPlace").asBoolean()).isFalse();
        assertThat(pin.path("placeRecord").asText()).isEqualTo("NONE");
        assertThat(read(a).path("pins").get(0).path("name").asText()).isEqualTo("동네 빵집");
        assertThat(placesOf(a)).isEmpty();
    }

    @Test void nullPinsFromOldClientKeepStoredPins() throws Exception {
        var a = newUser();
        var first = putOk(a, body(null, "일기", List.of(), List.of(pin(11, "동네 빵집", LAT, LNG))));
        var second = putOk(a, body(version(first), "일기 수정", List.of(), null));
        assertThat(second.path("pins")).hasSize(1);
        var third = putOk(a, body(version(second), "일기 수정 2", List.of(), List.of()));
        assertThat(third.path("pins")).isEmpty();
    }

    @Test void pinLinkToMissingPinIsRejected() throws Exception {
        var a = newUser();
        var link = Map.of("start", 0, "end", 2, "kind", "DIARY_PIN", "id", 99);
        send(a, body(null, "빵집", List.of(link), List.of(pin(11, "동네 빵집", LAT, LNG)))).andExpect(status().isBadRequest());
        send(a, body(null, "빵집", List.of(link), null)).andExpect(status().isBadRequest());
        assertThat(read(a).path("version").isMissingNode() || read(a).path("version").isNull()).isTrue();
    }

    @Test void pinLinkRendersPreviewWithPinName() throws Exception {
        var a = newUser();
        var link = Map.of("start", 0, "end", 2, "kind", "DIARY_PIN", "id", 11);
        var saved = putOk(a, body(null, "빵집", List.of(link), List.of(pin(11, "동네 빵집", LAT, LNG))));
        var preview = saved.path("previews").get(0);
        assertThat(preview.path("kind").asText()).isEqualTo("DIARY_PIN");
        assertThat(preview.path("available").asBoolean()).isTrue();
        assertThat(preview.path("title").asText()).isEqualTo("동네 빵집");
        assertThat(preview.path("category").asText()).isEqualTo("지도 핀");
        assertThat(preview.path("amount").isNull()).isTrue();
        assertThat(read(a).path("previews").get(0).path("title").asText()).isEqualTo("동네 빵집");
    }

    @Test void saveToPlaceCreatesPlaceAndVisitOnDiaryDate() throws Exception {
        var a = newUser();
        var saved = putOk(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        assertThat(placesOf(a)).hasSize(1);
        assertThat(visitsOf(a)).hasSize(1);
        var visit = visitsOf(a).get(0);
        assertThat(visit.getTitle()).isEqualTo("메가박스 홍대");
        assertThat(visit.getVisitDate()).isEqualTo(LocalDate.parse(DAY));
        assertThat(visit.getVisitTime()).isNull();
        assertThat(visit.getMemo()).isNull();
        assertThat(placesOf(a).get(0).getLatitude()).isEqualTo(LAT);
        var pin = saved.path("pins").get(0);
        assertThat(pin.path("placeRecord").asText()).isEqualTo("LINKED");
        assertThat(pin.path("placeVisitId").asLong()).isEqualTo(visit.getId());
        assertThat(pin.path("placeId").asLong()).isEqualTo(placesOf(a).get(0).getId());
        assertThat(read(a).path("pins").get(0).path("placeRecord").asText()).isEqualTo("LINKED");
    }

    @Test void secondSaveDoesNotDuplicateVisit() throws Exception {
        var a = newUser();
        var first = putOk(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        var second = putOk(a, body(version(first), "영화 수정", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(placesOf(a)).hasSize(1);
        assertThat(second.path("pins").get(0).path("placeVisitId").asLong()).isEqualTo(first.path("pins").get(0).path("placeVisitId").asLong());
    }

    @Test void restoringADeletedPinReusesItsVisit() throws Exception {
        var a = newUser();
        var first = putOk(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        var removed = putOk(a, body(version(first), "영화", List.of(), List.of()));
        assertThat(removed.path("pins")).isEmpty();
        var restored = putOk(a, body(version(removed), "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        assertThat(placesOf(a)).hasSize(1);
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(restored.path("pins").get(0).path("placeRecord").asText()).isEqualTo("LINKED");
        assertThat(restored.path("pins").get(0).path("placeVisitId").asLong()).isEqualTo(first.path("pins").get(0).path("placeVisitId").asLong());
    }

    @Test void clientSuppliedPlaceVisitIdIsIgnored() throws Exception {
        var a = newUser(); var b = newUser();
        var theirs = place(b, "남의 장소", 37.0, 127.0); var theirVisit = visit(b, theirs, "남의 방문", LocalDate.parse(DAY));
        var forged = savePin(21, "메가박스 홍대", LAT, LNG);
        forged.put("placeId", theirs.getId()); forged.put("placeVisitId", theirVisit.getId()); forged.put("placeRecord", "LINKED");
        var saved = putOk(a, body(null, "영화", List.of(), List.of(forged)));
        var pin = saved.path("pins").get(0);
        assertThat(pin.path("placeVisitId").asLong()).isNotEqualTo(theirVisit.getId());
        assertThat(pin.path("placeId").asLong()).isNotEqualTo(theirs.getId());
        assertThat(visitsOf(a)).hasSize(1);
        // a forged id on a pin that does not ask for a place record stays empty
        var plain = pin(22, "다른 곳", 37.1, 127.1); plain.put("placeVisitId", theirVisit.getId());
        var second = putOk(a, body(version(saved), "영화", List.of(), List.of(forged, plain)));
        assertThat(second.path("pins").get(1).path("placeVisitId").isNull()).isTrue();
        assertThat(second.path("pins").get(1).path("placeRecord").asText()).isEqualTo("NONE");
        assertThat(visits.findById(theirVisit.getId())).isPresent();
    }

    @Test void reusesNearbySameNamePlace() throws Exception {
        var a = newUser();
        // about 100 m north of the pin
        var existing = place(a, "메가박스 홍대점", LAT + 0.0009, LNG);
        var saved = putOk(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        assertThat(placesOf(a)).hasSize(1);
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(visitsOf(a).get(0).getPlace().getId()).isEqualTo(existing.getId());
        assertThat(saved.path("pins").get(0).path("placeId").asLong()).isEqualTo(existing.getId());
    }

    @Test void createsNewPlaceWhenFarOrDifferentName() throws Exception {
        var a = newUser();
        place(a, "메가박스 홍대점", LAT + 0.0018, LNG); // about 200 m
        place(a, "동네 빵집", LAT + 0.0001, LNG);       // about 10 m, other name
        putOk(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        assertThat(placesOf(a)).hasSize(3);
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(placesOf(a).stream().filter(p -> p.getId().equals(visitsOf(a).get(0).getPlace().getId())).findFirst().orElseThrow().getName()).isEqualTo("메가박스 홍대");
    }

    @Test void recordPlaceSourceIsReusedOnlyWhenOwnedAndNear() throws Exception {
        var a = newUser(); var b = newUser();
        var mine = place(a, "전혀 다른 이름", LAT + 0.0005, LNG);
        var theirs = place(b, "전혀 다른 이름", LAT, LNG);
        var viaMine = savePin(31, "메가박스 홍대", LAT, LNG); viaMine.put("sourceKind", "RECORD_PLACE"); viaMine.put("sourceId", mine.getId());
        putOk(a, body(null, "영화", List.of(), List.of(viaMine)));
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(visitsOf(a).get(0).getPlace().getId()).isEqualTo(mine.getId());

        var c = newUser();
        var viaTheirs = savePin(32, "메가박스 홍대", LAT, LNG); viaTheirs.put("sourceKind", "RECORD_PLACE"); viaTheirs.put("sourceId", theirs.getId());
        putOk(c, body(null, "영화", List.of(), List.of(viaTheirs)));
        assertThat(placesOf(c)).hasSize(1);
        assertThat(visitsOf(c).get(0).getPlace().getId()).isNotEqualTo(theirs.getId());
        assertThat(visitsOf(b)).isEmpty();

        var d = newUser();
        var far = place(d, "전혀 다른 이름", LAT + 0.01, LNG);
        var viaFar = savePin(33, "메가박스 홍대", LAT, LNG); viaFar.put("sourceKind", "RECORD_PLACE"); viaFar.put("sourceId", far.getId());
        putOk(d, body(null, "영화", List.of(), List.of(viaFar)));
        assertThat(placesOf(d)).hasSize(2);
        assertThat(visitsOf(d).get(0).getPlace().getId()).isNotEqualTo(far.getId());
    }

    @Test void reusesSameDayVisitWithSameName() throws Exception {
        var a = newUser();
        var existing = place(a, "메가박스 홍대점", LAT, LNG);
        var sameDay = visit(a, existing, "메가박스 홍대", LocalDate.parse(DAY));
        visit(a, existing, "메가박스 홍대", LocalDate.parse(DAY).minusDays(1));
        var saved = putOk(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대점", LAT, LNG))));
        assertThat(visitsOf(a)).hasSize(2);
        assertThat(saved.path("pins").get(0).path("placeVisitId").asLong()).isEqualTo(sameDay.getId());
    }

    @Test void placeVisitSourceIsInSourceAndCreatesNothing() throws Exception {
        var a = newUser();
        var p = place(a, "동네 공원", LAT, LNG);
        var v = visit(a, p, "산책", LocalDate.parse(DAY));
        var pin = savePin(41, "동네 공원", LAT, LNG); pin.put("sourceKind", "PLACE_VISIT"); pin.put("sourceId", v.getId());
        var saved = putOk(a, body(null, "산책", List.of(), List.of(pin)));
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(placesOf(a)).hasSize(1);
        assertThat(saved.path("pins").get(0).path("placeRecord").asText()).isEqualTo("IN_SOURCE");
        assertThat(saved.path("pins").get(0).path("placeVisitId").isNull()).isTrue();
        assertThat(saved.path("pins").get(0).path("placeId").asLong()).isEqualTo(p.getId());
        // a visit on another date is not "in source"
        var other = visit(a, p, "어제 산책", LocalDate.parse(DAY).minusDays(1));
        var elsewhere = savePin(42, "동네 공원", LAT, LNG); elsewhere.put("sourceKind", "PLACE_VISIT"); elsewhere.put("sourceId", other.getId());
        var second = putOk(a, body(version(saved), "산책", List.of(), List.of(pin, elsewhere)));
        assertThat(second.path("pins").get(1).path("placeRecord").asText()).isEqualTo("LINKED");
    }

    @Test void importedTravelSourceIsInSource() throws Exception {
        var a = newUser();
        var imported = place(a, "서울 장소", LAT, LNG); imported.setSourceTravelRecordId(777L); places.saveAndFlush(imported);
        var pin = savePin(51, "서울 장소", LAT, LNG); pin.put("sourceKind", "TRAVEL_RECORD"); pin.put("sourceId", 777);
        var saved = putOk(a, body(null, "여행", List.of(), List.of(pin)));
        assertThat(visitsOf(a)).isEmpty();
        assertThat(saved.path("pins").get(0).path("placeRecord").asText()).isEqualTo("IN_SOURCE");
        var foreign = newUser();
        var again = putOk(foreign, body(null, "여행", List.of(), List.of(pin)));
        assertThat(again.path("pins").get(0).path("placeRecord").asText()).isEqualTo("LINKED");
    }

    @Test void removingPinOrUncheckingKeepsVisit() throws Exception {
        var a = newUser();
        var first = putOk(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        var unchecked = putOk(a, body(version(first), "영화", List.of(), List.of(pin(21, "메가박스 홍대", LAT, LNG))));
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(unchecked.path("pins").get(0).path("placeRecord").asText()).isEqualTo("LINKED");
        var renamedMoved = putOk(a, body(version(unchecked), "영화", List.of(), List.of(savePin(21, "이름 바꿈", LAT + 1, LNG))));
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(visitsOf(a).get(0).getTitle()).isEqualTo("메가박스 홍대");
        assertThat(placesOf(a).get(0).getLatitude()).isEqualTo(LAT);
        var removed = putOk(a, body(version(renamedMoved), "영화", List.of(), List.of()));
        assertThat(removed.path("pins")).isEmpty();
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(placesOf(a)).hasSize(1);
    }

    @Test void deletingDiaryKeepsVisitAndClearsPins() throws Exception {
        var a = newUser();
        var saved = putOk(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        mvc.perform(delete(PATH).with(as(a)).with(csrf()).param("version", Long.toString(version(saved)))).andExpect(status().isNoContent());
        assertThat(visitsOf(a)).hasSize(1);
        assertThat(read(a).path("pins")).isEmpty();
        var recreated = putOk(a, body(null, "새 일기", List.of(), null));
        assertThat(recreated.path("pins")).isEmpty();
    }

    @Test void deletedVisitShowsMissing() throws Exception {
        var a = newUser();
        var saved = putOk(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        visits.deleteAll(visitsOf(a)); visits.flush();
        assertThat(read(a).path("pins").get(0).path("placeRecord").asText()).isEqualTo("MISSING");
        var again = putOk(a, body(version(saved), "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG))));
        assertThat(again.path("pins").get(0).path("placeRecord").asText()).isEqualTo("MISSING");
        assertThat(visitsOf(a)).isEmpty();
    }

    @Test void staleVersionCreatesNoPlace() throws Exception {
        var a = newUser();
        var first = putOk(a, body(null, "영화", List.of(), List.of(pin(21, "메가박스 홍대", LAT, LNG))));
        send(a, body(version(first) + 5, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG)))).andExpect(status().isConflict());
        assertThat(placesOf(a)).isEmpty();
        assertThat(visitsOf(a)).isEmpty();
        send(a, body(null, "영화", List.of(), List.of(savePin(21, "메가박스 홍대", LAT, LNG)))).andExpect(status().isConflict());
        assertThat(placesOf(a)).isEmpty();
    }

    @Test void invalidPinsAreRejectedWithoutSideEffects() throws Exception {
        var a = newUser();
        List<Object> pins = new ArrayList<>();
        for (int i = 1; i <= 31; i++) pins.add(pin(i, "핀" + i, LAT, LNG));
        send(a, body(null, "x", List.of(), pins)).andExpect(status().isBadRequest());
        send(a, body(null, "x", List.of(), List.of(pin(1, "", LAT, LNG)))).andExpect(status().isBadRequest());
        send(a, body(null, "x", List.of(), List.of(pin(1, "핀", 95.0, LNG)))).andExpect(status().isBadRequest());
        assertThat(placesOf(a)).isEmpty();
    }

    @Test void otherUserCannotSeePins() throws Exception {
        var a = newUser(); var b = newUser();
        putOk(a, body(null, "비밀", List.of(), List.of(pin(11, "비밀 장소", LAT, LNG))));
        var theirs = read(b);
        assertThat(theirs.path("text").asText()).isEmpty();
        assertThat(theirs.path("pins")).isEmpty();
        // b's PUT with the same pin id does not touch a's diary
        putOk(b, body(null, "내 일기", List.of(), List.of(pin(11, "내 장소", 1.0, 1.0))));
        assertThat(read(a).path("pins").get(0).path("name").asText()).isEqualTo("비밀 장소");
    }
}
