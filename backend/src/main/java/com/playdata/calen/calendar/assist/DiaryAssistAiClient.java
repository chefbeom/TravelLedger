package com.playdata.calen.calendar.assist;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.playdata.calen.calendar.assist.DiaryAssistPromptBuilder.Prompt;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeature;
import com.playdata.calen.ledger.ai.LedgerAiFeatureConfig;
import com.playdata.calen.ledger.ai.LedgerAiProvider;
import com.playdata.calen.ledger.ai.LedgerAiRequestQueue;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.net.SocketTimeoutException;
import java.time.Duration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.function.Function;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

/** Backend-only chat call for diary drafts. Never logs prompts, outputs, keys or provider bodies. */
@Component
public class DiaryAssistAiClient {

    private static final String WORKFLOW = "diary-assist";
    static final String INTENSE_WORKFLOW = "diary-assist-intense";
    static final String PLACE_WORKFLOW = "diary-places";

    /** Per-call request shape: JSON schema, sampling temperature, optional top_p (null = not sent) and token window. */
    public record ChatSpec(String workflow, String schemaName, ObjectNode schema, double temperature, Double topP, int minMaxTokens, int maxMaxTokens) {}

    private final LedgerAiAnalysisProperties properties;
    private final DiaryAssistProperties diaryProperties;
    private final LedgerAiRequestQueue requestQueue;
    private final ObjectMapper objectMapper;
    private MeterRegistry meterRegistry;

    @Autowired
    public DiaryAssistAiClient(
            LedgerAiAnalysisProperties properties,
            DiaryAssistProperties diaryProperties,
            LedgerAiRequestQueue requestQueue,
            ObjectMapper objectMapper
    ) {
        this.properties = properties;
        this.diaryProperties = diaryProperties;
        this.requestQueue = requestQueue;
        this.objectMapper = objectMapper;
    }

    @Autowired(required = false)
    void setMeterRegistry(MeterRegistry meterRegistry) {
        this.meterRegistry = meterRegistry;
    }

    /** Returns validated plain diary text from the given connection. A failure is never retried on another connection. */
    public String generate(LedgerAiFeature connection, Prompt prompt) {
        return execute(properties.featureConfig(connection), prompt, diarySpec(connection), DiaryAssistOutputPolicy::requireUsable);
    }

    /**
     * Runs one chat completion on the shared diary-assist connection and hands the raw content to
     * {@code parse}. Parsing happens inside the metered call so unusable output counts as a failure.
     */
    public <T> T complete(Prompt prompt, ChatSpec spec, Function<String, T> parse) {
        return execute(properties.featureConfig(LedgerAiFeature.DIARY_ASSIST), prompt, spec, parse);
    }

    private <T> T execute(LedgerAiFeatureConfig config, Prompt prompt, ChatSpec spec, Function<String, T> parse) {
        return requestQueue.execute(config, () -> call(config, prompt, spec, parse));
    }

    private ChatSpec diarySpec(LedgerAiFeature connection) {
        ObjectNode definition = objectMapper.createObjectNode();
        definition.put("type", "object");
        definition.put("additionalProperties", false);
        ArrayNode required = definition.putArray("required");
        required.add("ok");
        required.add("diary");
        ObjectNode schemaProperties = definition.putObject("properties");
        schemaProperties.putObject("ok").put("type", "boolean");
        schemaProperties.putObject("diary").put("type", "string");
        String workflow = connection == LedgerAiFeature.DIARY_ASSIST_INTENSE ? INTENSE_WORKFLOW : WORKFLOW;
        return new ChatSpec(workflow, "diary_draft", definition, diaryProperties.getTemperature(), diaryProperties.getTopP(),
                diaryProperties.getMinMaxTokens(), diaryProperties.getMaxMaxTokens());
    }

    Duration effectiveReadTimeout() {
        Duration shared = properties.getReadTimeout();
        Duration own = diaryProperties.getReadTimeout();
        return shared.compareTo(own) <= 0 ? shared : own;
    }

    protected RestClient createClient(LedgerAiFeatureConfig config) {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(properties.getConnectTimeout());
        requestFactory.setReadTimeout(effectiveReadTimeout());
        return RestClient.builder()
                .baseUrl(config.baseUrl())
                .requestFactory(requestFactory)
                .build();
    }

    private <T> T call(LedgerAiFeatureConfig config, Prompt prompt, ChatSpec spec, Function<String, T> parse) {
        Timer.Sample sample = meterRegistry == null ? null : Timer.start(meterRegistry);
        try {
            RestClient client = createClient(config);
            String model = resolveModel(client, config);
            String body = requestChat(client, config, prompt, model, spec);
            T result = parse.apply(extractContent(body));
            record(sample, "success", spec.workflow());
            return result;
        } catch (DiaryAssistException exception) {
            record(sample, "failure", spec.workflow());
            throw exception;
        } catch (RestClientResponseException exception) {
            record(sample, "failure", spec.workflow());
            throw DiaryAssistException.providerError();
        } catch (ResourceAccessException exception) {
            boolean timeout = hasCause(exception, SocketTimeoutException.class);
            record(sample, timeout ? "timeout" : "failure", spec.workflow());
            throw timeout ? DiaryAssistException.timeout() : DiaryAssistException.unreachable();
        } catch (RestClientException exception) {
            record(sample, "failure", spec.workflow());
            throw DiaryAssistException.providerError();
        } catch (JsonProcessingException exception) {
            record(sample, "failure", spec.workflow());
            throw DiaryAssistException.badOutput();
        }
    }

    private String resolveModel(RestClient client, LedgerAiFeatureConfig config) throws JsonProcessingException {
        String configured = config.model();
        if (configured != null && !configured.isBlank() && !"auto".equalsIgnoreCase(configured.trim())) {
            return configured.trim();
        }
        RestClient.RequestHeadersSpec<?> request = client.get().uri(config.modelsPath()).accept(MediaType.APPLICATION_JSON);
        if (hasText(config.apiKey())) {
            request = request.header("Authorization", "Bearer " + config.apiKey());
        }
        String body = request.retrieve().body(String.class);
        if (!hasText(body)) {
            throw DiaryAssistException.providerError();
        }
        JsonNode root = objectMapper.readTree(body);
        LinkedHashSet<String> ids = new LinkedHashSet<>();
        collectModelIds(ids, root.path("data"));
        collectModelIds(ids, root.path("models"));
        collectModelIds(ids, root);
        if (ids.isEmpty()) {
            throw DiaryAssistException.providerError();
        }
        return ids.iterator().next();
    }

    private void collectModelIds(LinkedHashSet<String> ids, JsonNode node) {
        if (node == null || node.isMissingNode() || node.isNull()) {
            return;
        }
        if (node.isArray()) {
            node.forEach(item -> collectModelIds(ids, item));
            return;
        }
        if (node.isTextual()) {
            if (hasText(node.asText())) {
                ids.add(node.asText().trim());
            }
            return;
        }
        for (String field : List.of("id", "model", "name", "path")) {
            String value = node.path(field).asText("");
            if (hasText(value)) {
                ids.add(value.trim());
                return;
            }
        }
    }

    private String requestChat(RestClient client, LedgerAiFeatureConfig config, Prompt prompt, String model, ChatSpec spec) {
        if (config.usesOllama()) {
            return post(client, config, ollamaBody(config, prompt, model, spec));
        }
        try {
            return post(client, config, openAiBody(config, prompt, model, true, spec));
        } catch (RestClientResponseException exception) {
            if (!isJsonSchemaRejected(exception)) {
                throw exception;
            }
            return post(client, config, openAiBody(config, prompt, model, false, spec));
        }
    }

    private String post(RestClient client, LedgerAiFeatureConfig config, ObjectNode body) {
        RestClient.RequestBodySpec request = client.post()
                .uri(config.chatPath())
                .contentType(MediaType.APPLICATION_JSON)
                .accept(MediaType.APPLICATION_JSON);
        if (hasText(config.apiKey())) {
            request.header("Authorization", "Bearer " + config.apiKey());
        }
        return request.body(body).retrieve().body(String.class);
    }

    private int maxTokens(LedgerAiFeatureConfig config, ChatSpec spec) {
        int min = spec.minMaxTokens();
        int max = Math.max(min, spec.maxMaxTokens());
        return Math.min(max, Math.max(min, config.maxTokens()));
    }

    private ObjectNode openAiBody(LedgerAiFeatureConfig config, Prompt prompt, String model, boolean schema, ChatSpec spec) {
        ObjectNode root = objectMapper.createObjectNode();
        root.put("model", model);
        root.put("stream", false);
        addMessages(root, prompt);
        root.put("temperature", spec.temperature());
        if (spec.topP() != null) {
            root.put("top_p", spec.topP());
        }
        root.put("max_tokens", maxTokens(config, spec));
        // Reasoning models (e.g. Gemma 4) otherwise spend all of max_tokens on reasoning and return empty content.
        // LMSTUDIO covers every self-hosted OpenAI-compatible server; the official OpenAI API rejects these fields.
        if (config.provider() == LedgerAiProvider.LMSTUDIO) {
            root.putObject("chat_template_kwargs").put("enable_thinking", false);
            root.put("reasoning_budget", 0);
        }
        ObjectNode format = root.putObject("response_format");
        if (schema) {
            format.put("type", "json_schema");
            ObjectNode jsonSchema = format.putObject("json_schema");
            jsonSchema.put("name", spec.schemaName());
            jsonSchema.put("strict", true);
            jsonSchema.set("schema", spec.schema().deepCopy());
        } else {
            format.put("type", "json_object");
        }
        return root;
    }

    private ObjectNode ollamaBody(LedgerAiFeatureConfig config, Prompt prompt, String model, ChatSpec spec) {
        ObjectNode root = objectMapper.createObjectNode();
        root.put("model", model);
        root.put("stream", false);
        addMessages(root, prompt);
        root.put("format", "json");
        root.put("think", false);
        ObjectNode options = root.putObject("options");
        options.put("temperature", spec.temperature());
        if (spec.topP() != null) {
            options.put("top_p", spec.topP());
        }
        options.put("num_predict", maxTokens(config, spec));
        return root;
    }

    private void addMessages(ObjectNode root, Prompt prompt) {
        ArrayNode messages = root.putArray("messages");
        messages.addObject().put("role", "system").put("content", prompt.system());
        messages.addObject().put("role", "user").put("content", prompt.user());
    }

    private String extractContent(String body) throws JsonProcessingException {
        if (!hasText(body)) {
            throw DiaryAssistException.badOutput();
        }
        JsonNode root = objectMapper.readTree(body);
        JsonNode content = root.path("choices").path(0).path("message").path("content");
        if (!content.isTextual()) {
            content = root.path("message").path("content");
        }
        if (!content.isTextual()) {
            throw DiaryAssistException.badOutput();
        }
        return content.asText();
    }

    private boolean isJsonSchemaRejected(RestClientResponseException exception) {
        String body = exception.getResponseBodyAsString();
        String message = (exception.getMessage() + " " + (body == null ? "" : body)).toLowerCase(Locale.ROOT);
        return message.contains("response_format")
                || message.contains("json_schema")
                || message.contains("json schema")
                || message.contains("unsupported")
                || message.contains("invalid_request");
    }

    private static boolean hasCause(Throwable error, Class<? extends Throwable> type) {
        for (Throwable current = error; current != null; current = current.getCause() == current ? null : current.getCause()) {
            if (type.isInstance(current)) {
                return true;
            }
        }
        return false;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private void record(Timer.Sample sample, String status, String workflow) {
        if (meterRegistry == null) {
            return;
        }
        Counter.builder("calen.external.workflow.requests")
                .description("External workflow/client requests")
                .tag("workflow", workflow)
                .tag("status", status)
                .register(meterRegistry)
                .increment();
        if (sample != null) {
            sample.stop(Timer.builder("calen.external.workflow.request")
                    .description("External workflow/client request duration")
                    .tag("workflow", workflow)
                    .tag("status", status)
                    .register(meterRegistry));
        }
    }
}
