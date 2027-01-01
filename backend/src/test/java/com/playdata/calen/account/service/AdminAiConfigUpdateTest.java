package com.playdata.calen.account.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.client.ExpectedCount.once;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.dto.AdminAiConfigUpdateRequest;
import com.playdata.calen.account.dto.AdminAiConfigUpdateRequest.Feature;
import com.playdata.calen.account.dto.AdminAiConfigUpdateRequest.Server;
import com.playdata.calen.account.dto.AdminAiProbeRequest;
import com.playdata.calen.account.dto.AdminAiRoutingUpdateRequest;
import com.playdata.calen.account.dto.AdminAiServerCandidateRequest;
import com.playdata.calen.account.security.AdminOpsSecretCipher;
import com.playdata.calen.common.config.MinioProperties;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeature;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.RestClient;

class AdminAiConfigUpdateTest {

    private static final String KEY_A = "server-key-a";
    private static final String KEY_B = "server-key-b";

    private DriverManagerDataSource dataSource;
    private JdbcTemplate jdbc;
    private LedgerAiAnalysisProperties properties;
    private AdminOpsSecretCipher cipher;
    private AdminOpsControlService service;
    private int probeClientCalls;

    private AdminOpsControlService create(JdbcTemplate jdbc, LedgerAiAnalysisProperties properties) {
        return new AdminOpsControlService(properties, new MinioProperties(), mock(MinioBackupArchiveService.class), jdbc, new ObjectMapper(), cipher) {
            @Override
            protected RestClient createProbeClient(String baseUrl, Duration connectTimeout, Duration readTimeout) {
                probeClientCalls++;
                return super.createProbeClient(baseUrl, connectTimeout, readTimeout);
            }
        };
    }

    private void setUp() {
        dataSource = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        jdbc = new JdbcTemplate(dataSource);
        properties = new LedgerAiAnalysisProperties();
        cipher = new AdminOpsSecretCipher("test-key-for-admin-ops");
        service = create(jdbc, properties);
        service.initializePersistedSettings();
    }

    private static Server server(String key, String title, String provider, String model, String baseUrl) {
        return new Server(key, title, provider, model, baseUrl, "/v1/chat/completions", "/v1/models", 0.2, 4096, null, false);
    }

    private static Server withKey(Server s, String apiKey, boolean clear) {
        return new Server(s.presetKey(), s.title(), s.provider(), s.model(), s.baseUrl(), s.chatPath(), s.modelsPath(), s.temperature(), s.maxTokens(), apiKey, clear);
    }

    private static Map<String, Feature> features(Feature ledger, Feature image, Feature excel, Feature diary) {
        Map<String, Feature> map = new LinkedHashMap<>();
        if (ledger != null) map.put("ledger", ledger);
        if (image != null) map.put("image", image);
        if (excel != null) map.put("excel", excel);
        if (diary != null) map.put("diary", diary);
        return map;
    }

    private static Feature server(String key, String model, Boolean enabled) {
        return new Feature("SERVER", key, model, enabled);
    }

    private static AdminAiConfigUpdateRequest.Shared shared(boolean enforce, String hosts) {
        return new AdminAiConfigUpdateRequest.Shared(true, enforce, hosts, 5L, 300L);
    }

    private String setting(String key) {
        List<String> rows = jdbc.queryForList("select setting_value from admin_ops_control_settings where setting_key = ?", String.class, key);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private long rowCount() {
        return jdbc.queryForObject("select count(*) from admin_ops_control_settings", Long.class);
    }

    private static Map<String, String> errorsOf(Runnable action) {
        try {
            action.run();
        } catch (AdminAiConfigValidationException exception) {
            return exception.fieldErrors();
        }
        throw new AssertionError("expected validation failure");
    }

    @Test
    void savesServersFeaturesAndSharedAtomically() {
        setUp();
        var a = withKey(server(KEY_A, "로컬 LM Studio", "lmstudio", "auto", "http://127.0.0.1:1234"), null, false);
        var b = withKey(server(KEY_B, "OpenAI 키", "openai", "gpt-test", "https://api.openai.com"), "test-key", false);
        int connected = service.updateAiConfig(new AdminAiConfigUpdateRequest(shared(true, "127.0.0.1,localhost,api.openai.com"), List.of(a, b),
                features(server(KEY_A, "", true), server(KEY_B, "", true), new Feature("NONE", null, "", null), server(KEY_A, "qwen2.5-7b", true))));
        assertThat(connected).isEqualTo(3);
        assertThat(setting("ai.routing.candidate.0")).contains(KEY_A);
        assertThat(setting("ai.routing.candidate.1")).contains(KEY_B);
        assertThat(setting("ai.routing.configured")).isEqualTo("true");
        assertThat(setting("ai.routing.connection.ledger")).isEqualTo(KEY_A);
        assertThat(setting("ai.routing.connection.excel")).isEmpty();
        assertThat(setting("ai.routing.connection.diary")).isEqualTo(KEY_A);
        assertThat(setting("ai.routing.model.diary")).isEqualTo("qwen2.5-7b");
        assertThat(setting("ai.routing.enabled.diary")).isEqualTo("true");
        assertThat(setting("ai.routing.enabled.excel")).isEqualTo("false");
        assertThat(setting("ai.feature.diary.base-url")).isEqualTo("http://127.0.0.1:1234");
        assertThat(setting("ai.feature.diary.model")).isEqualTo("qwen2.5-7b");
        assertThat(setting("ai.allowed-provider-hosts")).isEqualTo("127.0.0.1,localhost,api.openai.com");
        assertThat(setting("ai.connect-timeout-seconds")).isEqualTo("5");

        var diary = properties.featureConfig(LedgerAiFeature.DIARY_ASSIST);
        assertThat(diary.model()).isEqualTo("qwen2.5-7b");
        assertThat(diary.baseUrl()).isEqualTo("http://127.0.0.1:1234");
        assertThat(properties.getDiary().isEnabled()).isTrue();
        assertThat(properties.featureConfig(LedgerAiFeature.LEDGER_ANALYSIS).model()).isEqualTo("auto");
        assertThat(properties.featureConfig(LedgerAiFeature.IMAGE_ANALYSIS).apiKey()).isEqualTo("test-key");
        assertThat(properties.getExcel().isEnabled()).isFalse();
        assertThat(properties.getConnectTimeout().toSeconds()).isEqualTo(5);
        assertThat(properties.getReadTimeout().toSeconds()).isEqualTo(300);

        // survives a restart
        var reloaded = new LedgerAiAnalysisProperties();
        create(jdbc, reloaded).initializePersistedSettings();
        assertThat(reloaded.featureConfig(LedgerAiFeature.DIARY_ASSIST).model()).isEqualTo("qwen2.5-7b");
        assertThat(reloaded.getDiary().isEnabled()).isTrue();
    }

    @Test
    void appliesInMemoryOnlyAfterCommit() {
        setUp();
        var tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
        var request = new AdminAiConfigUpdateRequest(shared(true, "127.0.0.1"), List.of(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234")),
                features(null, null, null, server(KEY_A, "", true)));
        tx.executeWithoutResult(status -> {
            service.updateAiConfig(request);
            assertThat(properties.getDiary().isEnabled()).isFalse();
            assertThat(properties.getAllowedProviderHosts()).contains("localhost");
            status.setRollbackOnly();
        });
        assertThat(properties.getDiary().isEnabled()).isFalse();
        assertThat(properties.getAllowedProviderHosts()).contains("localhost");
        assertThat(rowCount()).isZero();
        tx.executeWithoutResult(status -> service.updateAiConfig(request));
        assertThat(properties.getDiary().isEnabled()).isTrue();
        assertThat(properties.getAllowedProviderHosts()).isEqualTo("127.0.0.1");
    }

    @Test
    void rejectsServerHostOutsideAllowlist() {
        setUp();
        var outside = server(KEY_A, "A", "lmstudio", "m", "http://other.example.test:1234");
        var errors = errorsOf(() -> service.updateAiConfig(new AdminAiConfigUpdateRequest(shared(true, "localhost"), List.of(outside), null)));
        assertThat(errors).containsKey("servers[0].baseUrl");
        assertThat(errors.get("servers[0].baseUrl")).isEqualTo("허용 호스트 목록에 없는 주소입니다.");
        assertThat(rowCount()).isZero();
        // the NEW list is what counts, and enforcement off allows anything
        service.updateAiConfig(new AdminAiConfigUpdateRequest(shared(true, "other.example.test"), List.of(outside), null));
        assertThat(setting("ai.routing.candidate.0")).contains("other.example.test");
        service.updateAiConfig(new AdminAiConfigUpdateRequest(shared(false, "localhost"), List.of(outside), null));
    }

    @Test
    void rejectsOpenAiAutoModel() {
        setUp();
        var errors = errorsOf(() -> service.updateAiConfig(new AdminAiConfigUpdateRequest(null,
                List.of(server(KEY_A, "A", "openai", "auto", "https://api.openai.com")), null)));
        assertThat(errors).containsKey("servers[0].model");
        assertThat(rowCount()).isZero();
    }

    @Test
    void rejectsKeyAndClearTogether() {
        setUp();
        var both = withKey(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234"), "test-key", true);
        assertThat(errorsOf(() -> service.updateAiConfig(new AdminAiConfigUpdateRequest(null, List.of(both), null)))).containsKey("servers[0].apiKey");
    }

    @Test
    void rejectsUnknownServerKey() {
        setUp();
        var errors = errorsOf(() -> service.updateAiConfig(new AdminAiConfigUpdateRequest(null,
                List.of(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234")), features(null, null, null, server("missing", "", true)))));
        assertThat(errors).containsKey("features.diary.serverKey");
        assertThat(rowCount()).isZero();
        assertThat(errorsOf(() -> service.updateAiConfig(new AdminAiConfigUpdateRequest(null, null, Map.of("calendar", new Feature("NONE", null, "", null)))))).containsKey("features.calendar");
    }

    @Test
    void rejectsKeepWhenConnected() {
        setUp();
        service.updateAiConfig(new AdminAiConfigUpdateRequest(null, List.of(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234")),
                features(null, null, null, server(KEY_A, "", true))));
        var errors = errorsOf(() -> service.updateAiConfig(new AdminAiConfigUpdateRequest(null, null,
                features(null, null, null, new Feature("KEEP", null, "", true)))));
        assertThat(errors).containsKey("features.diary.source");
        assertThat(errors.get("features.diary.source")).isEqualTo("기존 설정 유지는 서버에 연결되지 않은 기능에만 쓸 수 있습니다.");
    }

    @Test
    void rejectsSevenServers() {
        setUp();
        List<Server> seven = new ArrayList<>();
        for (int i = 0; i < 7; i++) seven.add(server("key-" + i, "S" + i, "lmstudio", "m", "http://127.0.0.1:1234"));
        assertThat(errorsOf(() -> service.updateAiConfig(new AdminAiConfigUpdateRequest(null, seven, null)))).containsKey("servers");
        assertThat(rowCount()).isZero();
    }

    @Test
    void reportsAllFieldErrorsAtOnce() {
        setUp();
        var bad = new Server("", "", "n8n", "", "ftp://x", "v1", "/v1/models", 5.0, 10, null, false);
        var errors = errorsOf(() -> service.updateAiConfig(new AdminAiConfigUpdateRequest(
                new AdminAiConfigUpdateRequest.Shared(null, null, "h".repeat(4001), 0L, 601L), List.of(bad), null)));
        assertThat(errors).containsKeys("shared.allowedProviderHosts", "shared.connectTimeoutSeconds", "shared.readTimeoutSeconds",
                "servers[0].presetKey", "servers[0].title", "servers[0].provider", "servers[0].model", "servers[0].baseUrl",
                "servers[0].chatPath", "servers[0].temperature", "servers[0].maxTokens");
    }

    @Test
    void removedServerSecretsAreDeleted() {
        setUp();
        var a = withKey(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234"), "secret-a", false);
        var b = withKey(server(KEY_B, "B", "lmstudio", "m", "http://127.0.0.1:1235"), "secret-b", false);
        service.updateAiConfig(new AdminAiConfigUpdateRequest(null, List.of(a, b), null));
        assertThat(jdbc.queryForList("select setting_key from admin_ops_control_settings where setting_key like 'ai.preset.%'")).hasSize(2);
        service.updateAiConfig(new AdminAiConfigUpdateRequest(null, List.of(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234")), null));
        assertThat(jdbc.queryForList("select setting_key from admin_ops_control_settings where setting_key like 'ai.preset.%'")).hasSize(1);
        assertThat(setting("ai.routing.candidate.1")).isNull();
        service.updateAiConfig(new AdminAiConfigUpdateRequest(null, List.of(withKey(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234"), null, true)), null));
        assertThat(jdbc.queryForList("select setting_key from admin_ops_control_settings where setting_key like 'ai.preset.%'")).isEmpty();
    }

    @Test
    void newApiKeyIsEncryptedAndNeverReturned() throws Exception {
        setUp();
        var a = withKey(server(KEY_A, "A", "openai", "gpt-test", "http://127.0.0.1:1"), "sk-plain-secret-value", false);
        service.updateAiConfig(new AdminAiConfigUpdateRequest(shared(true, "127.0.0.1"), List.of(a), features(null, null, null, server(KEY_A, "", true))));
        assertThat(jdbc.queryForList("select setting_value from admin_ops_control_settings", String.class)).noneMatch(v -> v != null && v.contains("sk-plain-secret-value"));
        var snapshot = service.getSnapshot();
        String serialized = new ObjectMapper().writeValueAsString(snapshot);
        assertThat(serialized).doesNotContain("sk-plain-secret-value");
        assertThat(snapshot.ai().candidateServers()).singleElement().satisfies(c -> assertThat(c.apiKeyConfigured()).isTrue());
        assertThat(snapshot.ai().diaryAssist().apiKeyConfigured()).isTrue();
        assertThat(snapshot.ai().featureConnections()).containsEntry("diary", KEY_A);
        assertThat(snapshot.ai().featureModels()).containsEntry("diary", "");
        assertThat(snapshot.ai().featureEnabled()).containsEntry("diary", true).containsEntry("ledger", true);
    }

    @Test
    void keepLeavesFeatureSettingsButAppliesEnabledAndModel() {
        setUp();
        properties.getLedger().setProvider("ollama");
        properties.getLedger().setBaseUrl("http://127.0.0.1:11434");
        properties.getLedger().setModel("old-model");
        service.updateAiConfig(new AdminAiConfigUpdateRequest(null, List.of(), features(new Feature("KEEP", null, "new-model", false), null, null, null)));
        assertThat(properties.getLedger().getProvider()).isEqualTo("ollama");
        assertThat(properties.getLedger().getBaseUrl()).isEqualTo("http://127.0.0.1:11434");
        assertThat(properties.getLedger().getModel()).isEqualTo("new-model");
        assertThat(properties.getLedger().isEnabled()).isFalse();
        assertThat(setting("ai.routing.connection.ledger")).isEmpty();
        assertThat(setting("ai.routing.model.ledger")).isEqualTo("new-model");
        assertThat(setting("ai.feature.ledger.base-url")).isEqualTo("http://127.0.0.1:11434");
    }

    @Test
    void missingFeatureIsUntouched() {
        setUp();
        service.updateAiConfig(new AdminAiConfigUpdateRequest(null, List.of(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234")),
                features(null, server(KEY_A, "", true), null, null)));
        String model = properties.getImage().getModel();
        service.updateAiConfig(new AdminAiConfigUpdateRequest(null, List.of(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234")),
                features(null, null, null, server(KEY_A, "", true))));
        assertThat(setting("ai.routing.connection.image")).isEqualTo(KEY_A);
        assertThat(properties.getImage().isEnabled()).isTrue();
        assertThat(properties.getImage().getModel()).isEqualTo(model);
        assertThat(properties.getLedger().isEnabled()).isTrue();
        assertThat(setting("ai.routing.connection.ledger")).isNull();
    }

    @Test
    void legacyRoutingEndpointDoesNotTouchDiary() {
        setUp();
        service.updateAiConfig(new AdminAiConfigUpdateRequest(null, List.of(server(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234")),
                features(null, null, null, server(KEY_A, "", true))));
        var candidate = new AdminAiServerCandidateRequest(KEY_A, "A", "lmstudio", "m", "http://127.0.0.1:1234", "/v1/chat/completions", "/v1/models", 0.2, 4096);
        service.updateAiRouting(new AdminAiRoutingUpdateRequest(List.of(candidate), Map.of("ledger", KEY_A)));
        assertThat(setting("ai.routing.connection.diary")).isEqualTo(KEY_A);
        assertThat(properties.getDiary().isEnabled()).isTrue();
        assertThat(properties.featureConfig(LedgerAiFeature.DIARY_ASSIST).baseUrl()).isEqualTo("http://127.0.0.1:1234");
    }

    @Test
    void legacyFeatureEndpointAcceptsDiary() {
        setUp();
        var request = new com.playdata.calen.account.dto.AdminAiControlUpdateRequest(
                null, "lmstudio", "legacy-model", null, null, null, null,
                "http://127.0.0.1:1", "/v1/chat/completions", "/v1/models", null, null,
                null, null, null, null, null,
                null, null, null, null, null,
                "diary", null, null, null, null, null, null, null, null);
        service.updateAi(request);
        assertThat(properties.getDiary().isEnabled()).isTrue();
        assertThat(properties.getDiary().getModel()).isEqualTo("legacy-model");
        assertThat(setting("ai.feature.diary.model")).isEqualTo("legacy-model");
        assertThat(LedgerAiFeature.from("diary-assist")).isEqualTo(LedgerAiFeature.DIARY_ASSIST);
    }

    @Test
    void savesAndReloadsIntenseConnection() {
        setUp();
        var base = server(KEY_A, "A", "lmstudio", "base-model", "http://127.0.0.1:1");
        var dedicated = withKey(server(KEY_B, "B", "lmstudio", "auto", "http://127.0.0.1:2"), "test-key", false);
        var requested = features(null, null, null, server(KEY_A, "", true));
        requested.put("diary-intense", server(KEY_B, "intense-model", true));
        int connected = service.updateAiConfig(new AdminAiConfigUpdateRequest(shared(true, "127.0.0.1"), List.of(base, dedicated), requested));

        assertThat(connected).isEqualTo(2);
        assertThat(setting("ai.routing.connection.diary")).isEqualTo(KEY_A);
        assertThat(setting("ai.routing.connection.diary-intense")).isEqualTo(KEY_B);
        assertThat(setting("ai.routing.model.diary-intense")).isEqualTo("intense-model");
        assertThat(setting("ai.routing.enabled.diary-intense")).isEqualTo("true");
        assertThat(setting("ai.feature.diary-intense.base-url")).isEqualTo("http://127.0.0.1:2");
        assertThat(setting("ai.feature.diary-intense.model")).isEqualTo("intense-model");
        assertThat(setting("ai.feature.diary-intense.enabled")).isEqualTo("true");
        assertThat(setting("ai.feature.diary.base-url")).isEqualTo("http://127.0.0.1:1");
        assertThat(properties.featureConfig(LedgerAiFeature.DIARY_ASSIST).model()).isEqualTo("base-model");

        var snapshot = service.getSnapshot();
        assertThat(snapshot.ai().diaryAssistIntense().enabled()).isTrue();
        assertThat(snapshot.ai().diaryAssistIntense().model()).isEqualTo("intense-model");
        assertThat(snapshot.ai().diaryAssistIntense().baseUrl()).isEqualTo("http://127.0.0.1:2");
        assertThat(snapshot.ai().diaryAssist().baseUrl()).isEqualTo("http://127.0.0.1:1");
        assertThat(snapshot.ai().featureConnections()).containsEntry("diary", KEY_A).containsEntry("diary-intense", KEY_B);
        assertThat(snapshot.ai().featureModels()).containsEntry("diary-intense", "intense-model");
        assertThat(snapshot.ai().featureEnabled()).containsEntry("diary-intense", true);
        assertThat(snapshot.diaryIntenseAiServer().baseUrl()).isEqualTo("http://127.0.0.1:2");

        // survives a restart
        var reloaded = new LedgerAiAnalysisProperties();
        create(jdbc, reloaded).initializePersistedSettings();
        var config = reloaded.featureConfig(LedgerAiFeature.DIARY_ASSIST_INTENSE);
        assertThat(reloaded.getDiaryIntense().isEnabled()).isTrue();
        assertThat(config.baseUrl()).isEqualTo("http://127.0.0.1:2");
        assertThat(config.model()).isEqualTo("intense-model");
        assertThat(config.apiKey()).isEqualTo("test-key");
        assertThat(reloaded.featureConfig(LedgerAiFeature.DIARY_ASSIST).baseUrl()).isEqualTo("http://127.0.0.1:1");
    }

    @Test
    void oldSettingsLoadWithIntenseOff() {
        setUp();
        Map.of("ai.feature.diary.provider", "lmstudio", "ai.feature.diary.base-url", "http://127.0.0.1:1",
                        "ai.feature.diary.model", "base-model", "ai.feature.diary.enabled", "true")
                .forEach((key, value) -> jdbc.update("insert into admin_ops_control_settings (setting_key, setting_value) values (?, ?)", key, value));
        var reloaded = new LedgerAiAnalysisProperties();
        var restarted = create(jdbc, reloaded);
        restarted.initializePersistedSettings();

        assertThat(reloaded.getDiary().isEnabled()).isTrue();
        assertThat(reloaded.getDiaryIntense().isEnabled()).isFalse();
        var snapshot = restarted.getSnapshot();
        assertThat(snapshot.ai().diaryAssistIntense().enabled()).isFalse();
        assertThat(snapshot.ai().featureConnections()).containsEntry("diary-intense", "");
        assertThat(snapshot.ai().featureEnabled()).containsEntry("diary-intense", false).containsEntry("diary", true);
        assertThat(snapshot.diaryIntenseAiServer().reachable()).isFalse();
    }

    @Test
    void legacyFeatureEndpointAcceptsIntense() {
        setUp();
        var request = new com.playdata.calen.account.dto.AdminAiControlUpdateRequest(
                null, "lmstudio", "intense-model", null, null, null, null,
                "http://127.0.0.1:1", "/v1/chat/completions", "/v1/models", null, null,
                null, null, null, null, null,
                null, null, null, null, null,
                "diary-intense", null, null, null, null, null, null, null, null);
        service.updateAi(request);
        assertThat(properties.getDiaryIntense().isEnabled()).isTrue();
        assertThat(properties.getDiaryIntense().getModel()).isEqualTo("intense-model");
        assertThat(setting("ai.feature.diary-intense.model")).isEqualTo("intense-model");
        assertThat(properties.getDiary().isEnabled()).isFalse();
        assertThat(LedgerAiFeature.from("diary-assist-intense")).isEqualTo(LedgerAiFeature.DIARY_ASSIST_INTENSE);
    }

    @Test
    void probeRefusesDisallowedHostWithoutNetwork() {
        setUp();
        var result = service.probeAiCandidate(new AdminAiProbeRequest(null, "lmstudio", "http://other.example.test:1234", "/v1/models", null, true, "localhost"));
        assertThat(result.reachable()).isFalse();
        assertThat(result.message()).isEqualTo("허용 호스트 목록에 없는 주소입니다.");
        assertThat(probeClientCalls).isZero();
    }

    @Test
    void probeUsesSavedPresetSecretWhenNoKeyGiven() {
        setUp();
        service.updateAiConfig(new AdminAiConfigUpdateRequest(shared(true, "127.0.0.1"),
                List.of(withKey(server(KEY_A, "A", "openai", "gpt-test", "http://127.0.0.1:1"), "test-key", false)), null));
        var holder = new MockRestServiceServer[1];
        var probing = new AdminOpsControlService(properties, new MinioProperties(), mock(MinioBackupArchiveService.class), jdbc, new ObjectMapper(), cipher) {
            @Override
            protected RestClient createProbeClient(String baseUrl, Duration connectTimeout, Duration readTimeout) {
                RestClient.Builder builder = RestClient.builder().baseUrl(baseUrl);
                holder[0] = MockRestServiceServer.bindTo(builder).build();
                holder[0].expect(once(), requestTo("http://127.0.0.1:1/v1/models")).andExpect(header("Authorization", "Bearer test-key"))
                        .andRespond(withSuccess("{\"data\":[{\"id\":\"gpt-test\"},{\"id\":\"other\"}]}", MediaType.APPLICATION_JSON));
                return builder.build();
            }
        };
        var result = probing.probeAiCandidate(new AdminAiProbeRequest(KEY_A, "openai", "http://127.0.0.1:1", "/v1/models", null, null, null));
        assertThat(result.reachable()).isTrue();
        assertThat(result.models()).containsExactly("gpt-test", "other");
        holder[0].verify();
    }

    @Test
    void probeDoesNotFollowRedirect() throws Exception {
        setUp();
        AtomicInteger redirectedHits = new AtomicInteger();
        HttpServer http = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        http.createContext("/v1/models", exchange -> {
            exchange.getResponseHeaders().add("Location", "/elsewhere");
            exchange.sendResponseHeaders(302, -1);
            exchange.close();
        });
        http.createContext("/elsewhere", exchange -> {
            redirectedHits.incrementAndGet();
            exchange.sendResponseHeaders(200, -1);
            exchange.close();
        });
        http.start();
        try {
            var result = service.probeAiCandidate(new AdminAiProbeRequest(null, "lmstudio", "http://127.0.0.1:" + http.getAddress().getPort(), "/v1/models", null, true, "127.0.0.1"));
            assertThat(result.reachable()).isFalse();
            assertThat(redirectedHits).hasValue(0);
            assertThat(probeClientCalls).isEqualTo(1);
        } finally {
            http.stop(0);
        }
    }

    @Test
    void probeRejectsN8nAndBadUrl() {
        setUp();
        assertThatThrownBy(() -> service.probeAiCandidate(new AdminAiProbeRequest(null, "n8n", "http://127.0.0.1:1", "/v1/models", null, null, null)))
                .isInstanceOf(com.playdata.calen.common.exception.BadRequestException.class);
        assertThatThrownBy(() -> service.probeAiCandidate(new AdminAiProbeRequest(null, "lmstudio", "ftp://127.0.0.1", "/v1/models", null, null, null)))
                .isInstanceOf(com.playdata.calen.common.exception.BadRequestException.class);
        assertThatThrownBy(() -> service.probeAiCandidate(new AdminAiProbeRequest(null, "lmstudio", "http://127.0.0.1:1", "v1/models", null, null, null)))
                .isInstanceOf(com.playdata.calen.common.exception.BadRequestException.class);
        assertThat(probeClientCalls).isZero();
    }

    @Test
    void snapshotDedupesIdenticalEndpoints() throws Exception {
        setUp();
        AtomicInteger hits = new AtomicInteger();
        HttpServer http = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        http.createContext("/v1/models", exchange -> {
            hits.incrementAndGet();
            byte[] body = "{\"data\":[{\"id\":\"m1\"}]}".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        http.start();
        try {
            var s = server(KEY_A, "A", "lmstudio", "m1", "http://127.0.0.1:" + http.getAddress().getPort());
            var requested = features(server(KEY_A, "", true), server(KEY_A, "", true), server(KEY_A, "", true), server(KEY_A, "", true));
            requested.put("diary-intense", server(KEY_A, "", true));
            service.updateAiConfig(new AdminAiConfigUpdateRequest(shared(true, "127.0.0.1"), List.of(s), requested));
            var snapshot = service.getSnapshot();
            assertThat(hits).hasValue(1);
            assertThat(snapshot.aiServer().reachable()).isTrue();
            assertThat(snapshot.diaryAiServer().reachable()).isTrue();
            assertThat(snapshot.diaryAiServer().message()).contains("Diary assist").doesNotContain("Ledger AI analysis").doesNotContain("(intense)");
            assertThat(snapshot.diaryIntenseAiServer().reachable()).isTrue();
            assertThat(snapshot.diaryIntenseAiServer().message()).startsWith("Diary assist (intense) server").doesNotContain("Ledger AI analysis");
            assertThat(snapshot.imageAiServer().message()).contains("Image analysis");
            assertThat(snapshot.excelAiServer().models()).containsExactly("m1");
        } finally {
            http.stop(0);
        }
    }
}
