package com.playdata.calen.calendar.pins.search;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.domain.AppUserRole;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@SpringBootTest(properties = {"app.seed.enabled=false", "app.place-search.kakao-rest-api-key=test-key-not-real",
        "spring.datasource.url=jdbc:h2:mem:diary-place-search-controller;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
@AutoConfigureMockMvc
class DiaryPlaceSearchControllerTest {
    private static final String PATH = "/api/integrated-calendar/diary/places/search";
    private static final PlaceHit HIT = new PlaceHit("KAKAO:1001", "메가박스 홍대", "서울 마포구 양화로 147", "영화관", 37.556812, 126.922401);

    @Autowired MockMvc mvc;
    @Autowired AppUserRepository users;
    @Autowired PlaceSearchProperties properties;
    @MockitoBean KakaoLocalClient kakao;

    @AfterEach void restore() { properties.setPerUserPerMinute(40); }

    private RequestPostProcessor member() {
        var u = new AppUser(); u.setLoginId("pst-" + UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test"); u.setRole(AppUserRole.USER);
        return user(AppUserPrincipal.from(users.saveAndFlush(u)));
    }

    @Test void requiresAuthentication() throws Exception {
        mvc.perform(get(PATH).param("q", "메가박스")).andExpect(status().isUnauthorized());
    }

    @Test void returnsResultsNoStore() throws Exception {
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of(HIT));
        mvc.perform(get(PATH).with(member()).param("q", "메가박스 홍대점").param("near", "37.5665,126.9780"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.provider").value("KAKAO"))
                .andExpect(jsonPath("$.submitRequired").value(false))
                .andExpect(jsonPath("$.results.length()").value(1))
                .andExpect(jsonPath("$.results[0].key").value("KAKAO:1001"))
                .andExpect(jsonPath("$.results[0].name").value("메가박스 홍대"))
                .andExpect(jsonPath("$.results[0].address").value("서울 마포구 양화로 147"))
                .andExpect(jsonPath("$.results[0].category").value("영화관"))
                .andExpect(jsonPath("$.results[0].lat").value(37.556812))
                .andExpect(jsonPath("$.results[0].lng").value(126.922401));
    }

    @Test void literalPathDoesNotHitDateRoutes() throws Exception {
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of());
        mvc.perform(get(PATH).with(member()).param("q", "리터럴 경로")).andExpect(status().isOk()).andExpect(jsonPath("$.provider").value("KAKAO"));
    }

    @Test void missingQIs400WithCode() throws Exception {
        mvc.perform(get(PATH).with(member())).andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.status").value(400)).andExpect(jsonPath("$.code").value("PLACE_SEARCH_INVALID"))
                .andExpect(jsonPath("$.message").value("검색어를 2~60자로 입력해 주세요.")).andExpect(jsonPath("$.retryAfterSeconds").doesNotExist());
        mvc.perform(get(PATH).with(member()).param("q", "가")).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("PLACE_SEARCH_INVALID"));
        mvc.perform(get(PATH).with(member()).param("q", "메가박스").param("submit", "maybe")).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("PLACE_SEARCH_INVALID"));
    }

    @Test void malformedNearIs400() throws Exception {
        mvc.perform(get(PATH).with(member()).param("q", "메가박스").param("near", "서울")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("PLACE_SEARCH_INVALID"));
    }

    @Test void rateLimited429WithRetryAfterHeader() throws Exception {
        properties.setPerUserPerMinute(1);
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of(HIT));
        var who = member();
        mvc.perform(get(PATH).with(who).param("q", "첫번째 검색")).andExpect(status().isOk());
        var result = mvc.perform(get(PATH).with(who).param("q", "두번째 검색")).andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("PLACE_SEARCH_RATE_LIMITED")).andExpect(jsonPath("$.status").value(429))
                .andExpect(jsonPath("$.message").value("장소 검색이 너무 잦습니다. 잠시 후 다시 시도해 주세요."))
                .andExpect(jsonPath("$.retryAfterSeconds").isNumber()).andReturn();
        assertThat(Integer.parseInt(result.getResponse().getHeader("Retry-After"))).isBetween(1, 60);
    }

    @Test void errorsExposeNoProviderDetails() throws Exception {
        when(kakao.search(anyString(), any(), anyInt())).thenThrow(new IllegalStateException("dapi.kakao.com KakaoAK test-key-not-real"));
        var body = mvc.perform(get(PATH).with(member()).param("q", "실패할 검색")).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("PLACE_SEARCH_UNAVAILABLE")).andExpect(jsonPath("$.status").value(503))
                .andExpect(jsonPath("$.message").value("장소 검색 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요."))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("dapi").doesNotContain("KakaoAK").doesNotContain("test-key-not-real").doesNotContain("IllegalState");
    }

    @Test void blankKeyBehaviourIsExposedAsSubmitRequired() throws Exception {
        var original = properties.getKakaoRestApiKey();
        properties.setKakaoRestApiKey("");
        try {
            mvc.perform(get(PATH).with(member()).param("q", "메가박스 홍대점")).andExpect(status().isOk())
                    .andExpect(jsonPath("$.provider").value("NOMINATIM")).andExpect(jsonPath("$.submitRequired").value(true))
                    .andExpect(jsonPath("$.results.length()").value(0));
        } finally {
            properties.setKakaoRestApiKey(original);
        }
    }
}
