package com.playdata.calen.calendar;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.recordmap.domain.PlaceVisit;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.repository.PlaceVisitRepository;
import com.playdata.calen.recordmap.repository.RecordPlaceRepository;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.repository.*;
import com.playdata.calen.travel.domain.*;
import com.playdata.calen.travel.repository.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-test;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
@AutoConfigureMockMvc
class CalendarDiaryIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired AppUserRepository users;
    @Autowired RecordPlaceRepository places;
    @Autowired PlaceVisitRepository visits;
    @Autowired LedgerEntryRepository ledger;
    @Autowired CategoryGroupRepository categories;
    @Autowired PaymentMethodRepository payments;
    @Autowired TravelPlanRepository plans;
    @Autowired TravelExpenseRecordRepository travelRecords;
    static final String PATH = "/api/integrated-calendar/diary";
    private AppUser newUser() { var u = new AppUser(); u.setLoginId("diary-" + UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test"); return users.saveAndFlush(u); }
    private org.springframework.test.web.servlet.request.RequestPostProcessor auth(AppUser u) { return user(AppUserPrincipal.from(u)); }
    @Test void persistsPrivatelyWithConflictsAndRetainsDeletedReference() throws Exception {
        var a = newUser(); var b = newUser();
        var p = new RecordPlace(); p.setOwnerId(a.getId()); p.setName("장소"); p.setLatitude(37.0); p.setLongitude(127.0); places.saveAndFlush(p);
        var visit = new PlaceVisit(); visit.setOwnerId(a.getId()); visit.setPlace(p); visit.setTitle("방문"); visit.setVisitDate(LocalDate.of(2024, 3, 1)); visits.saveAndFlush(visit);
        String date = PATH + "/2024-03-01";
        mvc.perform(get(date)).andExpect(status().isUnauthorized());
        mvc.perform(get(date).with(auth(a))).andExpect(status().isOk()).andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store"))).andExpect(jsonPath("$.version").doesNotExist());
        mvc.perform(put(date).with(auth(a)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content("{\"version\":null,\"text\":\"x\",\"links\":[{\"start\":0,\"end\":1,\"kind\":\"UNKNOWN\",\"id\":1}]}"))
                .andExpect(status().isBadRequest()).andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")));
        String body = "{\"version\":null,\"text\":\"방문\",\"links\":[{\"start\":0,\"end\":2,\"kind\":\"PLACE_VISIT\",\"id\":" + visit.getId() + "}]}";
        mvc.perform(put(date).with(auth(b)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isBadRequest());
        var foreignPlace = new RecordPlace(); foreignPlace.setOwnerId(b.getId()); foreignPlace.setName("타인 장소"); foreignPlace.setLatitude(37.0); foreignPlace.setLongitude(127.0); places.saveAndFlush(foreignPlace);
        var inconsistentVisit = new PlaceVisit(); inconsistentVisit.setOwnerId(a.getId()); inconsistentVisit.setPlace(foreignPlace); inconsistentVisit.setTitle("비정상 방문"); visits.saveAndFlush(inconsistentVisit);
        String inconsistent = body.replace("\"id\":" + visit.getId(), "\"id\":" + inconsistentVisit.getId());
        mvc.perform(put(date).with(auth(a)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(inconsistent)).andExpect(status().isBadRequest());
        String response = mvc.perform(put(date).with(auth(a)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk()).andExpect(jsonPath("$.previews[0].title").value("방문")).andExpect(jsonPath("$.previews[0].category").value("장소")).andReturn().getResponse().getContentAsString();
        long version = json.readTree(response).path("version").asLong();
        mvc.perform(put(date).with(auth(a)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isConflict());
        mvc.perform(get(PATH).with(auth(a)).param("from", "2024-03-01").param("to", "2024-03-31")).andExpect(jsonPath("$[0]").value("2024-03-01"));
        mvc.perform(get(PATH).with(auth(b)).param("from", "2024-03-01").param("to", "2024-03-31")).andExpect(content().json("[]"));
        visits.delete(visit); visits.flush();
        mvc.perform(get(date).with(auth(a))).andExpect(jsonPath("$.links[0].id").value(visit.getId())).andExpect(jsonPath("$.previews[0].available").value(false));
        String updated = body.replace("\"version\":null", "\"version\":" + version);
        JsonNode saved = json.readTree(mvc.perform(put(date).with(auth(a)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(updated)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(saved.path("version").asLong()).isGreaterThan(version);
        mvc.perform(delete(date).with(auth(a)).with(csrf()).param("version", Long.toString(version))).andExpect(status().isConflict());
        mvc.perform(delete(date).with(auth(a)).with(csrf()).param("version", saved.path("version").asText())).andExpect(status().isNoContent());
        mvc.perform(get(date).with(auth(a))).andExpect(jsonPath("$.version").doesNotExist());
        mvc.perform(put(date).with(auth(a)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content("{\"version\":null,\"text\":\"새 일기\",\"links\":[]}")).andExpect(status().isOk());
        mvc.perform(put(date).with(auth(a)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(updated)).andExpect(status().isConflict());
    }

    @Test void ledgerAndTravelReferencesRequireOwnershipAndBecomeUnavailableWhenRemoved() throws Exception {
        var a = newUser(); var b = newUser();
        var category = new CategoryGroup(); category.setOwner(a); category.setName("식비"); category.setEntryType(EntryType.EXPENSE); categories.saveAndFlush(category);
        var payment = new PaymentMethod(); payment.setOwner(a); payment.setName("현금"); payment.setKind(PaymentMethodKind.CASH); payments.saveAndFlush(payment);
        var entry = new LedgerEntry(); entry.setOwner(a); entry.setTitle("구매"); entry.setEntryDate(LocalDate.of(2024, 3, 1)); entry.setAmount(BigDecimal.TEN); entry.setEntryType(EntryType.EXPENSE); entry.setCategoryGroup(category); entry.setPaymentMethod(payment); ledger.saveAndFlush(entry);
        var plan = new TravelPlan(); plan.setOwner(a); plan.setName("여행"); plans.saveAndFlush(plan);
        var record = new TravelExpenseRecord(); record.setPlan(plan); record.setTitle("기차"); record.setCategory("교통"); record.setExpenseDate(LocalDate.of(2024, 3, 1)); record.setAmount(BigDecimal.TEN); travelRecords.saveAndFlush(record);
        String path = PATH + "/2024-03-02";
        String[] kinds = {"LEDGER_ENTRY", "TRAVEL_RECORD"}; long[] ids = {entry.getId(), record.getId()};
        for (int i = 0; i < kinds.length; i++) {
            String invalid = "{\"version\":null,\"text\":\"원본\",\"links\":[{\"start\":0,\"end\":2,\"kind\":\"" + kinds[i] + "\",\"id\":" + ids[i] + "}]}";
            mvc.perform(put(path).with(auth(b)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(invalid)).andExpect(status().isBadRequest());
        }
        String body = "{\"version\":null,\"text\":\"구매 기차\",\"links\":[{\"start\":0,\"end\":2,\"kind\":\"LEDGER_ENTRY\",\"id\":" + ids[0] + "},{\"start\":3,\"end\":5,\"kind\":\"TRAVEL_RECORD\",\"id\":" + ids[1] + "}]}";
        mvc.perform(put(path).with(auth(a)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk()).andExpect(jsonPath("$.previews[0].available").value(true)).andExpect(jsonPath("$.previews[1].available").value(true));
        entry.setDeletedAt(LocalDateTime.now()); ledger.saveAndFlush(entry); travelRecords.delete(record); travelRecords.flush();
        mvc.perform(get(path).with(auth(a))).andExpect(jsonPath("$.previews[0].available").value(false)).andExpect(jsonPath("$.previews[1].available").value(false));
        mvc.perform(get(path).with(auth(b))).andExpect(jsonPath("$.links.length()").value(0));
    }

    @Test void simultaneousFirstWritesHaveOneWinner() throws Exception {
        var owner = newUser(); var start = new CountDownLatch(1); var pool = Executors.newFixedThreadPool(2);
        try {
            Callable<Integer> write = () -> { start.await(); return mvc.perform(put(PATH + "/2024-04-01").with(auth(owner)).with(csrf()).contentType(MediaType.APPLICATION_JSON).content("{\"version\":null,\"text\":\"hello\",\"links\":[]}")).andReturn().getResponse().getStatus(); };
            var first = pool.submit(write); var second = pool.submit(write); start.countDown();
            assertThat(java.util.List.of(first.get(20, TimeUnit.SECONDS), second.get(20, TimeUnit.SECONDS))).containsExactlyInAnyOrder(200, 409);
        } finally { pool.shutdownNow(); }
    }
}
