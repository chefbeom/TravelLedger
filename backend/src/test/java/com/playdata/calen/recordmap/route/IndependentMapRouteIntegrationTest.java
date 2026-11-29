package com.playdata.calen.recordmap.route;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import java.util.Collections;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {"app.seed.enabled=true", "app.seed.allow-insecure-default-credentials=true",
        "spring.datasource.url=jdbc:h2:mem:independent-routes;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
@AutoConfigureMockMvc
class IndependentMapRouteIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired AppUserRepository users;
    @Autowired JdbcTemplate jdbc;
    private static final String BODY = """
            {"title":"Test route","recordDate":null,"lineColor":"#aabbcc","memo":"note",
             "points":[{"latitude":37.5,"longitude":127.0},{"latitude":38,"longitude":128}]}
            """;

    @Test void crudSecurityValidationAndPhysicalDeletion() throws Exception {
        var hana = user(AppUserPrincipal.from(users.findByLoginId("hana").orElseThrow()));
        var minsu = user(AppUserPrincipal.from(users.findByLoginId("minsu").orElseThrow()));
        mvc.perform(get("/api/record-map/routes")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/record-map/routes").with(hana).contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isForbidden());
        var created = mvc.perform(post("/api/record-map/routes").with(hana).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.recordDate").doesNotExist())
                .andExpect(jsonPath("$.lineColor").value("#AABBCC")).andReturn();
        long id = json.readTree(created.getResponse().getContentAsString()).get("id").asLong();
        mvc.perform(get("/api/record-map/routes").with(minsu)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(get("/api/record-map/routes/{id}", id).with(minsu)).andExpect(status().isNotFound());
        mvc.perform(put("/api/record-map/routes/{id}", id).with(minsu).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isNotFound());
        mvc.perform(delete("/api/record-map/routes/{id}", id).with(minsu).with(csrf())).andExpect(status().isNotFound());
        mvc.perform(put("/api/record-map/routes/{id}", id).with(hana).with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(BODY.replace("Test route", "Updated").replace("null", "\"2026-11-29\"")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.title").value("Updated")).andExpect(jsonPath("$.recordDate").value("2026-11-29"));
        for (String invalid : new String[]{BODY.replace("37.5", "91"), BODY.replace("127.0", "-181"),
                BODY.replace("#aabbcc", "red"), BODY.replace("Test route", " "),
                BODY.replace("Test route", "a".repeat(121)), BODY.replace("note", "m".repeat(501)),
                BODY.replace("37.5", "37.12345678"), BODY.replace(",{\"latitude\":38,\"longitude\":128}", ""),
                BODY.replace("{\"latitude\":38,\"longitude\":128}", "null"),
                BODY.replace("{\"latitude\":37.5,\"longitude\":127.0},{\"latitude\":38,\"longitude\":128}",
                        String.join(",", Collections.nCopies(1001, "{\"latitude\":1,\"longitude\":1}")))}) {
            mvc.perform(put("/api/record-map/routes/{id}", id).with(hana).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(invalid))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/record-map/routes/{id}", id).with(hana)).andExpect(jsonPath("$.title").value("Updated"));
        mvc.perform(delete("/api/record-map/routes/{id}", id).with(hana).with(csrf())).andExpect(status().isNoContent());
        mvc.perform(get("/api/record-map/routes/{id}", id).with(hana)).andExpect(status().isNotFound());

        AppUser temporary = new AppUser(); temporary.setLoginId("route-delete-test"); temporary.setDisplayName("Route delete test");
        temporary = users.saveAndFlush(temporary);
        var tempUser = user(AppUserPrincipal.from(temporary));
        mvc.perform(post("/api/record-map/routes").with(tempUser).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isCreated());
        jdbc.update("delete from app_users where id = ?", temporary.getId());
        assertThat(jdbc.queryForObject("select count(*) from record_map_routes where owner_id = ?", Long.class, temporary.getId())).isZero();
    }
}
