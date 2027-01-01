package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.headerDoesNotExist;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.calendar.assist.DiaryAssistPromptBuilder.Prompt;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeature;
import com.playdata.calen.ledger.ai.LedgerAiFeatureConfig;
import com.playdata.calen.ledger.ai.LedgerAiFeatureSettings;
import com.playdata.calen.ledger.ai.LedgerAiProvider;
import com.playdata.calen.ledger.ai.LedgerAiRequestQueue;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.io.IOException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class DiaryAssistAiClientTest {

    private static final String BODY = "아침에는 동네 빵집에 들렀다. 갓 나온 크루아상이 따뜻했다.";
    private static final String OPENAI_OK = "{\"choices\":[{\"message\":{\"content\":\"{\\\"ok\\\":true,\\\"diary\\\":\\\"" + BODY + "\\\"}\"}}]}";
    private static final String OLLAMA_OK = "{\"message\":{\"content\":\"{\\\"ok\\\":true,\\\"diary\\\":\\\"" + BODY + "\\\"}\"}}";
    private static final Prompt PROMPT = new Prompt("system-text", "user-text");
    private static final String CHAT = "http://127.0.0.1:1234/v1/chat/completions";
    private static final String INTENSE_URL = "https://intense.example.test";
    private static final String INTENSE_CHAT = INTENSE_URL + "/v1/chat/completions";
    private static final LedgerAiFeature BASE = LedgerAiFeature.DIARY_ASSIST;
    private static final LedgerAiFeature INTENSE = LedgerAiFeature.DIARY_ASSIST_INTENSE;

    private final LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
    private final DiaryAssistProperties diaryProperties = new DiaryAssistProperties();
    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private Consumer<MockRestServiceServer> expectations = server -> { };
    private MockRestServiceServer server;
    private final List<String> connectedTo = new ArrayList<>();

    private DiaryAssistAiClient client(String provider, String model, String key, Integer maxTokens) {
        LedgerAiFeatureSettings settings = properties.getDiary();
        settings.setEnabled(true);
        settings.setProvider(provider);
        settings.setModel(model);
        settings.setBaseUrl("http://127.0.0.1:1234");
        settings.setApiKey(key);
        settings.setMaxTokens(maxTokens);
        if ("ollama".equals(provider)) {
            settings.setChatPath("/api/chat");
            settings.setModelsPath("/api/tags");
        }
        DiaryAssistAiClient client = new DiaryAssistAiClient(properties, diaryProperties, new LedgerAiRequestQueue(), new ObjectMapper()) {
            @Override
            protected RestClient createClient(LedgerAiFeatureConfig config) {
                connectedTo.add(config.baseUrl());
                RestClient.Builder builder = RestClient.builder().baseUrl(config.baseUrl());
                server = MockRestServiceServer.bindTo(builder).build();
                expectations.accept(server);
                return builder.build();
            }
        };
        client.setMeterRegistry(meters);
        return client;
    }

    /** Base connection on 127.0.0.1 plus a dedicated connection for the intense tone. */
    private DiaryAssistAiClient intenseClient() {
        DiaryAssistAiClient client = client("lmstudio", "qwen-test", "", 2000);
        LedgerAiFeatureSettings intense = properties.getDiaryIntense();
        intense.setEnabled(true);
        intense.setProvider("lmstudio");
        intense.setModel("intense-model");
        intense.setBaseUrl(INTENSE_URL);
        intense.setApiKey("test-key");
        return client;
    }

    private double requests(String workflow, String status) {
        return meters.find("calen.external.workflow.requests").tag("workflow", workflow).tag("status", status).counter().count();
    }

    private static void assertCode(Runnable action, String code) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(DiaryAssistException.class, e -> assertThat(e.code()).isEqualTo(code));
    }

    @Test
    void sendsSchemaRequestWithTemperatureAndClampedMaxTokens() {
        expectations = s -> s.expect(once(), requestTo(CHAT)).andExpect(method(HttpMethod.POST))
                .andExpect(jsonPath("$.model").value("qwen-test"))
                .andExpect(jsonPath("$.stream").value(false))
                .andExpect(jsonPath("$.temperature").value(0.6))
                .andExpect(jsonPath("$.top_p").value(0.9))
                .andExpect(jsonPath("$.max_tokens").value(1200))
                .andExpect(jsonPath("$.chat_template_kwargs.enable_thinking").value(false))
                .andExpect(jsonPath("$.reasoning_budget").value(0))
                .andExpect(jsonPath("$.messages[0].role").value("system"))
                .andExpect(jsonPath("$.messages[0].content").value("system-text"))
                .andExpect(jsonPath("$.messages[1].content").value("user-text"))
                .andExpect(jsonPath("$.response_format.type").value("json_schema"))
                .andExpect(jsonPath("$.response_format.json_schema.name").value("diary_draft"))
                .andExpect(jsonPath("$.response_format.json_schema.strict").value(true))
                .andExpect(jsonPath("$.response_format.json_schema.schema.required[0]").value("ok"))
                .andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        assertThat(client("lmstudio", "qwen-test", "", 4096).generate(BASE, PROMPT)).isEqualTo(BODY);
        server.verify();

        expectations = s -> s.expect(once(), requestTo(CHAT)).andExpect(jsonPath("$.max_tokens").value(1024))
                .andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        client("lmstudio", "qwen-test", "", 512).generate(BASE, PROMPT);
        server.verify();
    }

    @Test
    void retriesWithJsonObjectWhenSchemaRejected() {
        expectations = s -> {
            s.expect(once(), requestTo(CHAT)).andExpect(jsonPath("$.response_format.type").value("json_schema"))
                    .andExpect(jsonPath("$.chat_template_kwargs.enable_thinking").value(false))
                    .andExpect(jsonPath("$.reasoning_budget").value(0))
                    .andRespond(withStatus(HttpStatus.BAD_REQUEST).contentType(MediaType.APPLICATION_JSON)
                            .body("{\"error\":\"'response_format.type' must be 'json_object'\"}"));
            s.expect(once(), requestTo(CHAT)).andExpect(jsonPath("$.response_format.type").value("json_object"))
                    .andExpect(jsonPath("$.chat_template_kwargs.enable_thinking").value(false))
                    .andExpect(jsonPath("$.reasoning_budget").value(0))
                    .andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        };
        assertThat(client("lmstudio", "qwen-test", "", 2000).generate(BASE, PROMPT)).isEqualTo(BODY);
        server.verify();
    }

    @Test
    void resolvesAutoModelFromModelsEndpoint() {
        expectations = s -> {
            s.expect(once(), requestTo("http://127.0.0.1:1234/v1/models")).andExpect(method(HttpMethod.GET))
                    .andRespond(withSuccess("{\"data\":[{\"id\":\"first-model\"},{\"id\":\"second\"}]}", MediaType.APPLICATION_JSON));
            s.expect(once(), requestTo(CHAT)).andExpect(jsonPath("$.model").value("first-model"))
                    .andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        };
        assertThat(client("lmstudio", "auto", "", 2000).generate(BASE, PROMPT)).isEqualTo(BODY);
        server.verify();
    }

    @Test
    void emptyModelListIsProviderError() {
        expectations = s -> s.expect(once(), requestTo("http://127.0.0.1:1234/v1/models"))
                .andRespond(withSuccess("{\"data\":[]}", MediaType.APPLICATION_JSON));
        assertCode(() -> client("lmstudio", "", "", 2000).generate(BASE, PROMPT), "DIARY_ASSIST_PROVIDER_ERROR");
    }

    @Test
    void ollamaUsesFormatJsonAndNumPredict() {
        expectations = s -> s.expect(once(), requestTo("http://127.0.0.1:1234/api/chat"))
                .andExpect(jsonPath("$.format").value("json"))
                .andExpect(jsonPath("$.stream").value(false))
                .andExpect(jsonPath("$.think").value(false))
                .andExpect(jsonPath("$.options.temperature").value(0.6))
                .andExpect(jsonPath("$.options.top_p").value(0.9))
                .andExpect(jsonPath("$.options.num_predict").value(1200))
                .andExpect(jsonPath("$.response_format").doesNotExist())
                .andExpect(jsonPath("$.chat_template_kwargs").doesNotExist())
                .andExpect(jsonPath("$.reasoning_budget").doesNotExist())
                .andRespond(withSuccess(OLLAMA_OK, MediaType.APPLICATION_JSON));
        assertThat(client("ollama", "llama-test", "", 2000).generate(BASE, PROMPT)).isEqualTo(BODY);
        server.verify();
    }

    @Test
    void sendsBearerOnlyWhenKeyConfigured() {
        expectations = s -> s.expect(once(), requestTo(CHAT)).andExpect(header("Authorization", "Bearer test-key"))
                .andExpect(jsonPath("$.chat_template_kwargs").doesNotExist())
                .andExpect(jsonPath("$.reasoning_budget").doesNotExist())
                .andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        client("openai", "gpt-test", "test-key", 2000).generate(BASE, PROMPT);
        server.verify();

        expectations = s -> s.expect(once(), requestTo(CHAT)).andExpect(headerDoesNotExist("Authorization"))
                .andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        client("lmstudio", "qwen-test", "", 2000).generate(BASE, PROMPT);
        server.verify();
    }

    @Test
    void okFalseIsBadOutput() {
        String bad = "{\"choices\":[{\"message\":{\"content\":\"{\\\"ok\\\":false,\\\"diary\\\":\\\"\\\"}\"}}]}";
        expectations = s -> s.expect(once(), requestTo(CHAT)).andRespond(withSuccess(bad, MediaType.APPLICATION_JSON));
        assertCode(() -> client("lmstudio", "qwen-test", "", 2000).generate(BASE, PROMPT), "DIARY_ASSIST_BAD_OUTPUT");
        assertThat(meters.find("calen.external.workflow.requests").tag("workflow", "diary-assist").tag("status", "failure").counter().count()).isEqualTo(1.0);
    }

    @Test
    void unusableEnvelopeIsBadOutput() {
        expectations = s -> s.expect(once(), requestTo(CHAT)).andRespond(withSuccess("{\"unexpected\":true}", MediaType.APPLICATION_JSON));
        assertCode(() -> client("lmstudio", "qwen-test", "", 2000).generate(BASE, PROMPT), "DIARY_ASSIST_BAD_OUTPUT");
    }

    @Test
    void httpErrorMapsToProviderErrorWithoutBody() {
        expectations = s -> s.expect(once(), requestTo(CHAT))
                .andRespond(withStatus(HttpStatus.INTERNAL_SERVER_ERROR).contentType(MediaType.APPLICATION_JSON).body("{\"error\":\"secret-xyz\"}"));
        assertThatThrownBy(() -> client("lmstudio", "qwen-test", "", 2000).generate(BASE, PROMPT))
                .isInstanceOfSatisfying(DiaryAssistException.class, e -> {
                    assertThat(e.code()).isEqualTo("DIARY_ASSIST_PROVIDER_ERROR");
                    assertThat(e.getMessage()).doesNotContain("secret-xyz");
                    assertThat(e.getCause()).isNull();
                });
    }

    @Test
    void readTimeoutMapsToTimeout() {
        expectations = s -> s.expect(once(), requestTo(CHAT)).andRespond(request -> { throw new SocketTimeoutException("read timed out"); });
        assertCode(() -> client("lmstudio", "qwen-test", "", 2000).generate(BASE, PROMPT), "DIARY_ASSIST_TIMEOUT");
        assertThat(meters.find("calen.external.workflow.requests").tag("status", "timeout").counter().count()).isEqualTo(1.0);
    }

    @Test
    void connectionRefusedMapsToUnreachable() {
        expectations = s -> s.expect(once(), requestTo(CHAT)).andRespond(request -> { throw new ConnectException("Connection refused"); });
        assertCode(() -> client("lmstudio", "qwen-test", "", 2000).generate(BASE, PROMPT), "DIARY_ASSIST_PROVIDER_UNREACHABLE");
    }

    @Test
    void readTimeoutIsCapped() {
        var client = client("lmstudio", "qwen-test", "", 2000);
        properties.setReadTimeout(Duration.ofSeconds(600));
        assertThat(client.effectiveReadTimeout()).isEqualTo(Duration.ofSeconds(75));
        properties.setReadTimeout(Duration.ofSeconds(30));
        assertThat(client.effectiveReadTimeout()).isEqualTo(Duration.ofSeconds(30));
    }

    @Test
    void recordsMetrics() {
        expectations = s -> s.expect(once(), requestTo(CHAT)).andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        client("lmstudio", "qwen-test", "", 2000).generate(BASE, PROMPT);
        assertThat(meters.find("calen.external.workflow.requests").tag("workflow", "diary-assist").tag("status", "success").counter().count()).isEqualTo(1.0);
        assertThat(meters.find("calen.external.workflow.request").tag("workflow", "diary-assist").tag("status", "success").timer().count()).isEqualTo(1L);
    }

    @Test
    void usesSharedQueue() {
        LedgerAiRequestQueue queue = mock(LedgerAiRequestQueue.class);
        when(queue.execute(any(), any())).thenReturn(BODY);
        properties.getDiary().setEnabled(true);
        properties.getDiary().setProvider("ollama");
        properties.getDiary().setBaseUrl("http://127.0.0.1:1234");
        var client = new DiaryAssistAiClient(properties, diaryProperties, queue, new ObjectMapper());
        assertThat(client.generate(BASE, PROMPT)).isEqualTo(BODY);
        var captor = org.mockito.ArgumentCaptor.forClass(LedgerAiFeatureConfig.class);
        verify(queue).execute(captor.capture(), any());
        assertThat(captor.getValue().provider()).isEqualTo(LedgerAiProvider.OLLAMA);
        assertThat(captor.getValue().baseUrl()).isEqualTo("http://127.0.0.1:1234");
    }
    @Test
    void completeUsesPlaceSchemaAndWorkflowTag() {
        String placesOk = "{\"choices\":[{\"message\":{\"content\":\"{\\\"places\\\":[]}\"}}]}";
        expectations = s -> s.expect(once(), requestTo(CHAT))
                .andExpect(jsonPath("$.response_format.json_schema.name").value("diary_places"))
                .andExpect(jsonPath("$.response_format.json_schema.schema.required[0]").value("places"))
                .andExpect(jsonPath("$.temperature").value(0.1))
                .andExpect(jsonPath("$.top_p").doesNotExist())
                .andExpect(jsonPath("$.max_tokens").value(1536))
                .andExpect(jsonPath("$.chat_template_kwargs.enable_thinking").value(false))
                .andExpect(jsonPath("$.reasoning_budget").value(0))
                .andRespond(withSuccess(placesOk, MediaType.APPLICATION_JSON));
        var spec = new DiaryAssistAiClient.ChatSpec(DiaryAssistAiClient.PLACE_WORKFLOW, "diary_places",
                DiaryPlaceOutputPolicy.schema(new ObjectMapper()), diaryProperties.getPlaceTemperature(), null,
                diaryProperties.getPlaceMinMaxTokens(), diaryProperties.getPlaceMaxMaxTokens());
        String content = client("lmstudio", "qwen-test", "", 4096).complete(PROMPT, spec, raw -> raw);
        server.verify();
        assertThat(content).isEqualTo("{\"places\":[]}");
        assertThat(meters.find("calen.external.workflow.requests").tag("workflow", "diary-places").tag("status", "success").counter().count()).isEqualTo(1.0);
        assertThat(meters.find("calen.external.workflow.requests").tag("workflow", "diary-assist").counter()).isNull();
    }

    @Test
    void intenseConnectionGetsTheFullSystemPrompt() {
        var prompt = new Prompt(DiaryAssistPromptBuilder.SYSTEM_PROMPT, "user-text");
        expectations = s -> s.expect(once(), requestTo(INTENSE_CHAT)).andExpect(method(HttpMethod.POST))
                .andExpect(header("Authorization", "Bearer test-key"))
                .andExpect(jsonPath("$.model").value("intense-model"))
                .andExpect(jsonPath("$.messages[0].role").value("system"))
                .andExpect(jsonPath("$.messages[0].content").value(DiaryAssistPromptBuilder.SYSTEM_PROMPT))
                .andExpect(jsonPath("$.messages[1].content").value("user-text"))
                .andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        assertThat(intenseClient().generate(INTENSE, prompt)).isEqualTo(BODY);
        server.verify();
        assertThat(connectedTo).containsExactly(INTENSE_URL);
    }

    @Test
    void intenseRefusalIsBadOutputAndNeverFallsBack() {
        for (String diary : List.of("", BODY)) {
            String refusal = "{\"choices\":[{\"message\":{\"content\":\"{\\\"ok\\\":false,\\\"diary\\\":\\\"" + diary + "\\\"}\"}}]}";
            expectations = s -> s.expect(once(), requestTo(INTENSE_CHAT)).andRespond(withSuccess(refusal, MediaType.APPLICATION_JSON));
            connectedTo.clear();
            var client = intenseClient();
            assertCode(() -> client.generate(INTENSE, PROMPT), "DIARY_ASSIST_BAD_OUTPUT");
            server.verify();
            assertThat(connectedTo).containsExactly(INTENSE_URL);
        }
        assertThat(requests("diary-assist-intense", "failure")).isEqualTo(2.0);
    }

    @Test
    void intenseFailuresDoNotCallTheBaseConnection() {
        expectations = s -> s.expect(once(), requestTo(INTENSE_CHAT))
                .andRespond(withStatus(HttpStatus.INTERNAL_SERVER_ERROR).contentType(MediaType.APPLICATION_JSON).body("{\"error\":\"boom\"}"));
        var failing = intenseClient();
        assertCode(() -> failing.generate(INTENSE, PROMPT), "DIARY_ASSIST_PROVIDER_ERROR");
        server.verify();
        assertThat(connectedTo).containsExactly(INTENSE_URL);

        expectations = s -> s.expect(once(), requestTo(INTENSE_CHAT))
                .andRespond(request -> { throw new SocketTimeoutException("read timed out"); });
        connectedTo.clear();
        var slow = intenseClient();
        assertCode(() -> slow.generate(INTENSE, PROMPT), "DIARY_ASSIST_TIMEOUT");
        server.verify();
        assertThat(connectedTo).containsExactly(INTENSE_URL);
        assertThat(requests("diary-assist-intense", "timeout")).isEqualTo(1.0);
        assertThat(meters.find("calen.external.workflow.requests").tag("workflow", "diary-assist").counter()).isNull();
    }

    @Test
    void recordsIntenseWorkflowTag() {
        expectations = s -> s.expect(once(), requestTo(INTENSE_CHAT)).andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        intenseClient().generate(INTENSE, PROMPT);
        assertThat(requests("diary-assist-intense", "success")).isEqualTo(1.0);
        assertThat(meters.find("calen.external.workflow.request").tag("workflow", "diary-assist-intense").tag("status", "success").timer().count()).isEqualTo(1L);
        assertThat(meters.find("calen.external.workflow.requests").tag("workflow", "diary-assist").counter()).isNull();
    }

    @Test
    void completeStaysOnTheBaseConnection() {
        expectations = s -> s.expect(once(), requestTo(CHAT)).andExpect(jsonPath("$.model").value("qwen-test"))
                .andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        var spec = new DiaryAssistAiClient.ChatSpec(DiaryAssistAiClient.PLACE_WORKFLOW, "diary_places",
                DiaryPlaceOutputPolicy.schema(new ObjectMapper()), 0.1, null, 512, 1536);
        intenseClient().complete(PROMPT, spec, raw -> raw);
        server.verify();
        assertThat(connectedTo).containsExactly("http://127.0.0.1:1234");
    }

    @Test
    void completeCountsParseFailureAsFailure() {
        expectations = s -> s.expect(once(), requestTo(CHAT)).andRespond(withSuccess(OPENAI_OK, MediaType.APPLICATION_JSON));
        var spec = new DiaryAssistAiClient.ChatSpec(DiaryAssistAiClient.PLACE_WORKFLOW, "diary_places",
                DiaryPlaceOutputPolicy.schema(new ObjectMapper()), 0.1, null, 512, 1536);
        assertCode(() -> client("lmstudio", "qwen-test", "", 2000).complete(PROMPT, spec, raw -> { throw DiaryAssistException.badOutput(); }), "DIARY_ASSIST_BAD_OUTPUT");
        assertThat(meters.find("calen.external.workflow.requests").tag("workflow", "diary-places").tag("status", "failure").counter().count()).isEqualTo(1.0);
    }

}
