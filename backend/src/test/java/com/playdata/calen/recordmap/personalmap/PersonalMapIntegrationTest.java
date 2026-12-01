package com.playdata.calen.recordmap.personalmap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.common.cache.RedisCacheService;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.repository.RecordPlaceRepository;
import com.playdata.calen.travel.service.TravelClusterRefreshCoordinator;
import com.playdata.calen.travel.service.TravelMediaStorageService;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {"app.seed.enabled=false",
        "spring.datasource.url=jdbc:h2:mem:personal-map-test;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password=",
        "spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false", "app.schema.legacy-updaters.enabled=false",
        "minio.endpoint=", "minio.access-key=", "minio.secret-key=", "app.travel.presigned-upload-enabled=false"})
@AutoConfigureMockMvc
class PersonalMapIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired AppUserRepository users;
    @Autowired RecordPlaceRepository places;
    @MockitoBean RedisCacheService redis;
    @MockitoBean TravelMediaStorageService storage;
    @MockitoBean TravelClusterRefreshCoordinator coordinator;

    @Test void ownerScopeRevisionAndOriginalIntact() throws Exception {
        var owner = userFixture(); var other = userFixture();
        var place = new RecordPlace(); place.setOwnerId(owner.getId()); place.setName("fixture"); place.setLatitude(37.0); place.setLongitude(127.0);
        place = places.saveAndFlush(place);
        String path = "/api/record-map/personal-maps";
        String body = "{\"name\":\"Map\",\"layers\":[{\"type\":\"PLACE\",\"sourceId\":" + place.getId() + ",\"visible\":true}]}";
        mvc.perform(post(path).with(user(AppUserPrincipal.from(other))).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNotFound());
        var created = json.readTree(mvc.perform(post(path).with(user(AppUserPrincipal.from(owner))).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        long id = created.path("id").asLong();
        assertThat(created.path("revision").asLong()).isZero();
        assertThat(created.path("layers").get(0).path("label").asText()).isEqualTo("fixture");
        mvc.perform(get(path + "/" + id).with(user(AppUserPrincipal.from(other)))).andExpect(status().isNotFound());
        assertThat(json.readTree(mvc.perform(get(path).with(user(AppUserPrincipal.from(owner)))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString())).hasSize(1);
        String update = "{\"name\":\"Changed\",\"expectedRevision\":0,\"layers\":[]}";
        var updated = json.readTree(mvc.perform(put(path + "/" + id).with(user(AppUserPrincipal.from(owner))).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(update))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(updated.path("revision").asLong()).isEqualTo(1);
        mvc.perform(put(path + "/" + id).with(user(AppUserPrincipal.from(owner))).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(update)).andExpect(status().isConflict());
        mvc.perform(delete(path + "/" + id).param("expectedRevision", "0").with(user(AppUserPrincipal.from(owner))).with(csrf())).andExpect(status().isConflict());
        mvc.perform(delete(path + "/" + id).param("expectedRevision", "1").with(user(AppUserPrincipal.from(other))).with(csrf())).andExpect(status().isNotFound());
        mvc.perform(delete(path + "/" + id).param("expectedRevision", "1").with(user(AppUserPrincipal.from(owner))).with(csrf())).andExpect(status().isNoContent());
        assertThat(places.existsById(place.getId())).isTrue();
    }

    @Test void transferredSourceIsNotReturned() throws Exception {
        var owner = userFixture(); var other = userFixture();
        var place = new RecordPlace(); place.setOwnerId(owner.getId()); place.setName("private"); place.setLatitude(0.0); place.setLongitude(0.0);
        place = places.saveAndFlush(place);
        String path = "/api/record-map/personal-maps";
        String body = "{\"name\":\"Map\",\"layers\":[{\"type\":\"PLACE\",\"sourceId\":" + place.getId() + ",\"visible\":false}]}";
        var created = json.readTree(mvc.perform(post(path).with(user(AppUserPrincipal.from(owner))).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        place.setOwnerId(other.getId()); places.saveAndFlush(place);
        var read = json.readTree(mvc.perform(get(path + "/" + created.path("id").asLong()).with(user(AppUserPrincipal.from(owner))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        assertThat(read.path("layers")).isEmpty();
    }
    @Test void writeWithoutCsrfIsForbidden() throws Exception {
        var owner = userFixture();
        mvc.perform(post("/api/record-map/personal-maps").with(user(AppUserPrincipal.from(owner)))
                .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"Map\"}"))
                .andExpect(status().isForbidden());
    }
    private AppUser userFixture() {
        var user = new AppUser(); user.setLoginId("personal-map-" + UUID.randomUUID()); user.setDisplayName("Fixture");
        user.setPasswordHash("test-only-hash"); return users.saveAndFlush(user);
    }
}
