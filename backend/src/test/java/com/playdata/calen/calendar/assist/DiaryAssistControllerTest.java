package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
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
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.ResultActions;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-assist-controller;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
@AutoConfigureMockMvc
class DiaryAssistControllerTest {
    private static final String BODY = "아침에는 동네 빵집에 들렀다. 갓 나온 크루아상이 따뜻했다.";
    private static final String VALID = "{\"keywords\":[{\"text\":\"동네 빵집\",\"detail\":\"크루아상\"}]}";

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired LedgerAiAnalysisProperties properties;
    @Autowired AppUserRepository users;
    @MockitoBean DiaryAssistAiClient client;

    private LedgerAiFeatureSettings original;
    private String allowedHosts;

    @BeforeEach void remember() {
        original = new LedgerAiFeatureSettings();
        var diary = properties.getDiary();
        original.setEnabled(diary.isEnabled());
        allowedHosts = properties.getAllowedProviderHosts();
    }

    @AfterEach void restore() {
        properties.setDiary(LedgerAiFeatureSettings.disabledByDefault());
        properties.setDiaryIntense(LedgerAiFeatureSettings.disabledByDefault());
        properties.setEnabled(true);
        properties.setAllowedProviderHosts(allowedHosts);
    }

    private void connectIntense(String baseUrl) {
        properties.setAllowedProviderHosts("127.0.0.1,intense.example.test");
        var intense = properties.getDiaryIntense();
        intense.setEnabled(true);
        intense.setProvider("lmstudio");
        intense.setBaseUrl(baseUrl);
        intense.setModel("intense-model");
        intense.setApiKey("test-key");
    }

    private void connect() {
        var diary = properties.getDiary();
        diary.setEnabled(true);
        diary.setProvider("lmstudio");
        diary.setBaseUrl("http://127.0.0.1:1234");
        diary.setModel("secret-model-x");
        diary.setApiKey("test-key");
    }

    private RequestPostProcessor principal(AppUserRole role) {
        var u = new AppUser();
        u.setLoginId("assist-" + java.util.UUID.randomUUID());
        u.setDisplayName("test");
        u.setPasswordHash("test");
        u.setRole(role);
        return user(AppUserPrincipal.from(users.saveAndFlush(u)));
    }

    private RequestPostProcessor member() {
        return principal(AppUserRole.USER);
    }

    private RequestPostProcessor admin() {
        return principal(AppUserRole.ADMIN);
    }

    private ResultActions generate(RequestPostProcessor who, String body) throws Exception {
        return mvc.perform(post("/api/integrated-calendar/diary/2024-02-15/assist").with(who).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    @Test
    void statusExposesNoProviderDetails() throws Exception {
        connect();
        String body = mvc.perform(get("/api/integrated-calendar/diary/assist/status").with(member()))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.available").value(true)).andExpect(jsonPath("$.reason").value("READY"))
                .andReturn().getResponse().getContentAsString();
        JsonNode node = json.readTree(body);
        var names = new java.util.ArrayList<String>();
        node.fieldNames().forEachRemaining(names::add);
        assertThat(names).containsExactlyInAnyOrder("available", "reason", "canConfigure", "limits", "unavailableTones");
        assertThat(node.path("unavailableTones")).isEmpty();
        assertThat(node.path("limits").path("minKeywordRows").asInt()).isZero();
        assertThat(node.path("limits").path("notesMaxLength").asInt()).isEqualTo(4000);
        assertThat(node.path("limits").path("maxKeywords").asInt()).isEqualTo(12);
        assertThat(body).doesNotContain("http").doesNotContain("127.0.0.1").doesNotContain("secret-model-x").doesNotContain("test-key").doesNotContain("lmstudio");
    }

    @Test
    void dedicatedConnectionExposesNoProviderDetails() throws Exception {
        connect();
        RequestPostProcessor who = member();
        connectIntense("https://intense.example.test");
        String ready = mvc.perform(get("/api/integrated-calendar/diary/assist/status").with(who))
                .andExpect(jsonPath("$.unavailableTones").isEmpty())
                .andReturn().getResponse().getContentAsString();

        connectIntense("http://not-allowed.example.test");
        String blocked = mvc.perform(get("/api/integrated-calendar/diary/assist/status").with(who))
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.unavailableTones[0]").value("INTENSE"))
                .andReturn().getResponse().getContentAsString();
        String refused = generate(who, "{\"notes\":\"산책을 했다.\",\"tone\":\"INTENSE\"}")
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("DIARY_ASSIST_NOT_CONNECTED"))
                .andExpect(jsonPath("$.field").value("tone"))
                .andExpect(jsonPath("$.message").value("고른 분위기는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요."))
                .andReturn().getResponse().getContentAsString();

        for (String body : java.util.List.of(ready, blocked, refused)) {
            assertThat(body).doesNotContain("http").doesNotContain("example.test").doesNotContain("127.0.0.1")
                    .doesNotContain("intense-model").doesNotContain("secret-model-x").doesNotContain("test-key").doesNotContain("lmstudio");
        }
    }

    @Test
    void notesAloneAreEnough() throws Exception {
        connect();
        when(client.generate(any(), any())).thenReturn(BODY);
        generate(member(), "{\"notes\":\"동네 빵집에 들렀다.\"}").andExpect(status().isOk()).andExpect(jsonPath("$.text").value(BODY));
    }

    @Test
    void statusDisabledByDefault() throws Exception {
        mvc.perform(get("/api/integrated-calendar/diary/assist/status").with(member()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.available").value(false)).andExpect(jsonPath("$.reason").value("DISABLED"));
    }

    @Test
    void statusCanConfigureOnlyForAdmin() throws Exception {
        mvc.perform(get("/api/integrated-calendar/diary/assist/status").with(member())).andExpect(jsonPath("$.canConfigure").value(false));
        mvc.perform(get("/api/integrated-calendar/diary/assist/status").with(admin())).andExpect(jsonPath("$.canConfigure").value(true));
        mvc.perform(get("/api/integrated-calendar/diary/assist/status")).andExpect(status().isUnauthorized());
    }

    @Test
    void generateRequiresCsrf() throws Exception {
        connect();
        mvc.perform(post("/api/integrated-calendar/diary/2024-02-15/assist").with(member()).contentType(MediaType.APPLICATION_JSON).content(VALID))
                .andExpect(status().isForbidden());
    }

    @Test
    void generateReturnsTextNoStore() throws Exception {
        connect();
        when(client.generate(any(), any())).thenReturn(BODY);
        generate(member(), VALID).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.text").value(BODY)).andExpect(jsonPath("$.usedItemCount").value(0));
    }

    @Test
    void invalidReturns400WithCodeAndField() throws Exception {
        connect();
        generate(member(), "{\"keywords\":[]}").andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", org.hamcrest.Matchers.containsString("no-store")))
                .andExpect(jsonPath("$.status").value(400)).andExpect(jsonPath("$.code").value("DIARY_ASSIST_INVALID"))
                .andExpect(jsonPath("$.field").value("notes")).andExpect(jsonPath("$.message").value("전체 메모나 키워드 중 하나는 입력해 주세요."));
    }

    @Test
    void disabledReturns503() throws Exception {
        generate(member(), VALID).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_DISABLED"));
    }

    @Test
    void notConnectedReturns503() throws Exception {
        connect();
        properties.getDiary().setProvider("n8n");
        generate(member(), VALID).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_NOT_CONNECTED"));
    }

    @Test
    void rateLimitedReturns429WithRetryAfterHeader() throws Exception {
        connect();
        when(client.generate(any(), any())).thenReturn(BODY);
        RequestPostProcessor who = member();
        for (int i = 0; i < 5; i++) generate(who, VALID).andExpect(status().isOk());
        generate(who, VALID).andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_RATE_LIMITED"))
                .andExpect(jsonPath("$.retryAfterSeconds").isNumber()).andExpect(header().exists("Retry-After"));
    }

    @Test
    void queueFullReturns429() throws Exception {
        connect();
        when(client.generate(any(), any())).thenThrow(new TooManyRequestsException("AI 서버의 대기 작업이 많습니다.", 30));
        generate(member(), VALID).andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_QUEUE_FULL"))
                .andExpect(jsonPath("$.retryAfterSeconds").value(30)).andExpect(header().string("Retry-After", "30"));
    }

    @Test
    void timeoutReturns504() throws Exception {
        connect();
        when(client.generate(any(), any())).thenThrow(DiaryAssistException.timeout());
        generate(member(), VALID).andExpect(status().isGatewayTimeout()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_TIMEOUT"));
    }

    @Test
    void providerErrorDoesNotLeakBody() throws Exception {
        connect();
        when(client.generate(any(), any())).thenThrow(DiaryAssistException.providerError());
        String body = generate(member(), VALID).andExpect(status().isBadGateway()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_PROVIDER_ERROR"))
                .andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("secret").doesNotContain("127.0.0.1").doesNotContain("test-key");
        assertThat(json.readTree(body).has("field")).isTrue();
    }

    @Test
    void malformedJsonReturns400Code() throws Exception {
        connect();
        generate(member(), "{not json").andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_INVALID"));
        mvc.perform(post("/api/integrated-calendar/diary/not-a-date/assist").with(member()).with(csrf()).contentType(MediaType.APPLICATION_JSON).content(VALID))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("DIARY_ASSIST_INVALID"));
    }
}
