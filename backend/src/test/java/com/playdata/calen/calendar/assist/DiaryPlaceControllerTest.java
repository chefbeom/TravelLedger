package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.domain.AppUserRole;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.common.exception.TooManyRequestsException;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeatureSettings;
import java.util.List;
import java.util.function.Function;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-place-controller;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
@AutoConfigureMockMvc
class DiaryPlaceControllerTest {
    private static final String PATH = "/api/integrated-calendar/diary/2024-02-15/places/suggest";
    private static final String BODY = "{\"text\":\"오후에 메가박스 홍대에서 영화를 봤다.\",\"includeLedger\":false}";
    private static final String MODEL = "{\"places\":[{\"name\":\"메가박스 홍대\",\"textQuote\":\"메가박스 홍대\",\"ledgerIds\":[]}]}";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired LedgerAiAnalysisProperties properties;
    @Autowired AppUserRepository users;
    @MockitoBean DiaryAssistAiClient client;
    @MockitoBean com.playdata.calen.calendar.pins.search.DiaryPlaceSearchService search;

    @AfterEach void restore() {
        properties.setDiary(LedgerAiFeatureSettings.disabledByDefault());
        properties.setEnabled(true);
    }

    private void connect() {
        var diary = properties.getDiary();
        diary.setEnabled(true); diary.setProvider("lmstudio"); diary.setBaseUrl("http://127.0.0.1:1234");
        diary.setModel("secret-model-x"); diary.setApiKey("test-key");
    }

    @SuppressWarnings("unchecked")
    private void modelReturns(String content) {
        when(client.complete(any(), any(), any())).thenAnswer(invocation -> ((Function<String, Object>) invocation.getArgument(2)).apply(content));
    }

    private RequestPostProcessor member() {
        var u = new AppUser(); u.setLoginId("pc-" + java.util.UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test"); u.setRole(AppUserRole.USER);
        return user(AppUserPrincipal.from(users.saveAndFlush(u)));
    }

    private ResultActions suggest(RequestPostProcessor who, String body) throws Exception {
        return mvc.perform(post(PATH).with(who).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    @Test void returnsSuggestionsNoStore() throws Exception {
        connect();
        modelReturns(MODEL);
        suggest(member(), BODY).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.suggestions[0].name").value("메가박스 홍대")).andExpect(jsonPath("$.suggestions[0].textStart").value(4))
                .andExpect(jsonPath("$.suggestions[0].textEnd").value(11)).andExpect(jsonPath("$.suggestions[0].location").doesNotExist())
                .andExpect(jsonPath("$.suggestions[0].alternatives.length()").value(0))
                .andExpect(jsonPath("$.usedLedgerCount").value(0)).andExpect(jsonPath("$.textTruncated").value(false));
    }

    @Test void unresolvedSuggestionExposesSearchAlternativesWithOrigin() throws Exception {
        connect();
        modelReturns(MODEL);
        when(search.lookupNames(any())).thenReturn(List.of(List.of(new com.playdata.calen.calendar.pins.search.PlaceHit("KAKAO:1", "메가박스 홍대", "서울 마포구 양화로 147", "영화관", 37.556812, 126.922401))));
        suggest(member(), BODY).andExpect(status().isOk())
                .andExpect(jsonPath("$.suggestions[0].location").doesNotExist())
                .andExpect(jsonPath("$.suggestions[0].alternatives[0].origin").value("SEARCH"))
                .andExpect(jsonPath("$.suggestions[0].alternatives[0].label").value("메가박스 홍대"))
                .andExpect(jsonPath("$.suggestions[0].alternatives[0].region").value("서울 마포구 양화로 147"))
                .andExpect(jsonPath("$.suggestions[0].alternatives[0].sourceKind").doesNotExist())
                .andExpect(jsonPath("$.suggestions[0].alternatives[0].lat").value(37.556812));
    }

    @Test void requiresAuthenticationAndCsrf() throws Exception {
        connect();
        mvc.perform(post(PATH).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isUnauthorized());
        mvc.perform(post(PATH).with(member()).contentType(MediaType.APPLICATION_JSON).content(BODY)).andExpect(status().isForbidden());
    }

    @Test void invalidRequestsReturn400WithCodeAndField() throws Exception {
        connect();
        suggest(member(), "{\"text\":\"\",\"includeLedger\":false}").andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.status").value(400)).andExpect(jsonPath("$.code").value("DIARY_ASSIST_INVALID"))
                .andExpect(jsonPath("$.field").value("text"));
        suggest(member(), "{not json").andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_INVALID"));
        mvc.perform(post("/api/integrated-calendar/diary/not-a-date/places/suggest").with(member()).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(BODY))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_INVALID"));
    }

    @Test void unavailableReturns503() throws Exception {
        suggest(member(), BODY).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_DISABLED"));
        connect();
        properties.getDiary().setProvider("n8n");
        suggest(member(), BODY).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_NOT_CONNECTED"));
    }

    @Test void rateLimitedReturns429WithRetryAfter() throws Exception {
        connect();
        modelReturns(MODEL);
        var who = member();
        for (int i = 0; i < 10; i++) suggest(who, BODY).andExpect(status().isOk());
        suggest(who, BODY).andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_RATE_LIMITED"))
                .andExpect(jsonPath("$.retryAfterSeconds").isNumber()).andExpect(header().exists("Retry-After"));
    }

    @Test void queueFullReturns429() throws Exception {
        connect();
        when(client.complete(any(), any(), any())).thenThrow(new TooManyRequestsException("AI 서버의 대기 작업이 많습니다.", 30));
        suggest(member(), BODY).andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_QUEUE_FULL"))
                .andExpect(jsonPath("$.retryAfterSeconds").value(30)).andExpect(header().string("Retry-After", "30"));
    }

    @Test void errorsExposeNoProviderDetails() throws Exception {
        connect();
        for (var failure : List.of(DiaryAssistException.timeout(), DiaryAssistException.providerError(), DiaryAssistException.unreachable(), DiaryAssistException.badOutput())) {
            org.mockito.Mockito.doThrow(failure).when(client).complete(any(), any(), any());
            String body = suggest(member(), BODY).andExpect(status().is(failure.status().value())).andExpect(jsonPath("$.code").value(failure.code()))
                    .andReturn().getResponse().getContentAsString();
            assertThat(body).doesNotContain("secret").doesNotContain("127.0.0.1").doesNotContain("test-key").doesNotContain("lmstudio");
            JsonNode node = json.readTree(body);
            var names = new java.util.ArrayList<String>();
            node.fieldNames().forEachRemaining(names::add);
            assertThat(names).containsExactlyInAnyOrder("status", "code", "message", "retryAfterSeconds", "field");
        }
    }
}
