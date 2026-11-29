package com.playdata.calen.recordmap.viewport;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.recordmap.domain.PlaceCollection;
import com.playdata.calen.recordmap.domain.PlaceVisit;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.dto.RecordMapDtos.ShareRequest;
import com.playdata.calen.recordmap.repository.PlaceCollectionRepository;
import com.playdata.calen.recordmap.repository.PlaceVisitRepository;
import com.playdata.calen.recordmap.repository.RecordPlaceRepository;
import com.playdata.calen.recordmap.service.RecordMapShareService;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(properties = {
    "app.seed.enabled=true", "app.seed.allow-insecure-default-credentials=true",
    "spring.datasource.url=jdbc:h2:mem:viewport-test;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
    "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password=",
    "spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false", "app.schema.legacy-updaters.enabled=false",
    "minio.endpoint=", "minio.access-key=", "minio.secret-key=", "app.travel.presigned-upload-enabled=false",
    "app.travel.media-storage-path=build-viewport-isolated/media"
})
@AutoConfigureMockMvc
@Transactional
class RecordMapViewportIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired AppUserRepository users;
    @Autowired RecordPlaceRepository places;
    @Autowired PlaceCollectionRepository collections;
    @Autowired PlaceVisitRepository visits;
    @Autowired RecordMapShareService shares;

    @Test void returnsEveryMatchingPlaceAcrossPagesWithoutCrossUserLeakage() throws Exception {
        long hana = id("hana"), minsu = id("minsu");
        for (int i = 0; i < 505; i++) place(hana, "viewport_bulk", 35, 127, false);
        place(hana, "viewport_bulk", 50, 127, false);
        place(minsu, "viewport_bulk", 35, 127, false);
        places.flush();
        Set<Long> ids = new HashSet<>();
        for (int page = 0; page < 6; page++) {
            var result = mvc.perform(bounds("hana", 30, 120, 40, 130).param("q", "viewport_bulk")
                    .param("page", "" + page).param("size", "100"))
                    .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                    .andReturn().getResponse().getContentAsString();
            JsonNode body = json.readTree(result);
            assertThat(body.path("totalPlaces").asInt()).isEqualTo(505);
            assertThat(body.path("totalPages").asInt()).isEqualTo(6);
            assertThat(body.path("page").asInt()).isEqualTo(page);
            assertThat(body.path("placesLimited").asBoolean()).isEqualTo(page < 5);
            for (JsonNode p : body.path("places")) assertThat(ids.add(p.path("id").asLong())).isTrue();
        }
        assertThat(ids).hasSize(505);
        mvc.perform(bounds("minsu", 30, 120, 40, 130).param("q", "viewport_bulk"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalPlaces").value(1));
        mvc.perform(get("/api/record-map/map").with(as("hana")).param("q", "viewport_bulk"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.places.length()").value(500))
                .andExpect(jsonPath("$.placesLimited").value(true));
    }

    @Test void handlesDatelineInclusiveEdgesAndEquivalentMeridians() throws Exception {
        long owner = id("hana");
        for (double lon : new double[]{170, 175, 180, -180, -175, -170, 0}) place(owner, "dateline_unique", 0, lon, false);
        places.flush();
        mvc.perform(bounds("hana", -1, 170, 1, -170).param("q", "dateline_unique"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalPlaces").value(6));
        mvc.perform(bounds("hana", -1, 170, 1, 180).param("q", "dateline_unique"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalPlaces").value(4));
        mvc.perform(bounds("hana", -1, -180, 1, -170).param("q", "dateline_unique"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalPlaces").value(4));
    }

    @Test void respectsCollectionStateDateSearchAndPreservesPublicShare() throws Exception {
        long owner = id("hana");
        var collection = new PlaceCollection(); collection.setOwnerId(owner); collection.setName("viewport collection");
        collection = collections.saveAndFlush(collection);
        var match = place(owner, "filter_unique", 35, 127, false);
        match.getCollections().add(collection); places.saveAndFlush(match);
        var visit = new PlaceVisit(); visit.setOwnerId(owner); visit.setPlace(match); visit.setTitle("special visit");
        visit.setVisitDate(LocalDate.of(2026, 11, 20)); visits.saveAndFlush(visit);
        place(owner, "filter_unique", 35, 127, false); places.flush();
        mvc.perform(bounds("hana", 30, 120, 40, 130).param("collectionId", collection.getId().toString())
                .param("state", "VISITED").param("from", "2026-11-20").param("to", "2026-11-20").param("q", "special visit"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalPlaces").value(1))
                .andExpect(jsonPath("$.places[0].id").value(match.getId()));
        mvc.perform(bounds("minsu", 30, 120, 40, 130).param("collectionId", collection.getId().toString()))
                .andExpect(status().isNotFound());
        String token = shares.create(owner, collection.getId(), new ShareRequest(false, 7)).token();
        mvc.perform(get("/api/record-map/public/{token}/map", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalPlaces").value(1))
                .andExpect(jsonPath("$.visitsIncluded").value(false));
    }

    @Test void signalsWhenVisitDataIsTruncated() throws Exception {
        long owner = id("hana");
        var place = place(owner, "visit_cap_unique", 35, 127, false);
        for (int i = 0; i < 201; i++) {
            var visit = new PlaceVisit(); visit.setOwnerId(owner); visit.setPlace(place);
            visit.setTitle("visit " + i); visit.setVisitDate(LocalDate.of(2026, 11, 20)); visits.save(visit);
        }
        visits.flush();
        mvc.perform(bounds("hana", 30, 120, 40, 130).param("q", "visit_cap_unique"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.totalPlaces").value(1))
                .andExpect(jsonPath("$.visits.length()").value(200)).andExpect(jsonPath("$.visitsLimited").value(true));
    }

    @Test void rejectsInvalidBoundsAndPaging() throws Exception {
        mvc.perform(bounds("hana", 10, 0, -10, 1)).andExpect(status().isBadRequest());
        mvc.perform(bounds("hana", -91, 0, 10, 1)).andExpect(status().isBadRequest());
        mvc.perform(bounds("hana", 0, 0, 10, 181)).andExpect(status().isBadRequest());
        mvc.perform(bounds("hana", Double.NaN, 0, 10, 1)).andExpect(status().isBadRequest());
        mvc.perform(bounds("hana", 0, 0, 10, 1).param("page", "-1")).andExpect(status().isBadRequest());
        mvc.perform(bounds("hana", 0, 0, 10, 1).param("page", "2147483647")) .andExpect(status().isBadRequest());
        mvc.perform(bounds("hana", 0, 0, 10, 1).param("size", "101")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/record-map/viewport").with(as("hana")).param("south", "0"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/record-map/viewport").with(as("hana")).param("south", "bad").param("west", "0").param("north", "1").param("east", "1"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/record-map/viewport").param("south", "0").param("west", "0").param("north", "1").param("east", "1"))
                .andExpect(status().is4xxClientError());
    }

    private RecordPlace place(long owner, String name, double lat, double lon, boolean visited) {
        var place = new RecordPlace(); place.setOwnerId(owner); place.setName(name); place.setLatitude(lat); place.setLongitude(lon);
        place.setManuallyVisited(visited); return places.save(place);
    }
    private long id(String login) { return users.findByLoginId(login).orElseThrow().getId(); }
    private org.springframework.test.web.servlet.request.RequestPostProcessor as(String login) {
        return user(AppUserPrincipal.from(users.findByLoginId(login).orElseThrow()));
    }
    private MockHttpServletRequestBuilder bounds(String login, double south, double west, double north, double east) {
        return get("/api/record-map/viewport").with(as(login)).param("south", "" + south).param("west", "" + west)
                .param("north", "" + north).param("east", "" + east);
    }
}
