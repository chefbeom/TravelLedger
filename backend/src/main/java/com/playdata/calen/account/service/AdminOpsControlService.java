package com.playdata.calen.account.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.dto.AdminAiConfigUpdateRequest;
import com.playdata.calen.account.dto.AdminAiControlResponse;
import com.playdata.calen.account.dto.AdminAiProbeRequest;
import com.playdata.calen.account.dto.AdminAiRoutingUpdateRequest;
import com.playdata.calen.account.dto.AdminAiServerProfileSecretUpdateRequest;
import com.playdata.calen.account.dto.AdminAiServerProfileSaveResponse;
import com.playdata.calen.account.dto.AdminAiServerCandidateRequest;
import com.playdata.calen.account.dto.AdminAiServerCandidateResponse;
import com.playdata.calen.account.dto.AdminAiFeatureConfigResponse;
import com.playdata.calen.account.security.AdminOpsSecretCipher;
import com.playdata.calen.account.dto.AdminAiControlUpdateRequest;
import com.playdata.calen.account.dto.AdminAiServerStatusResponse;
import com.playdata.calen.account.dto.AdminDataServerStatusResponse;
import com.playdata.calen.account.dto.AdminDataStorageControlUpdateRequest;
import com.playdata.calen.account.dto.AdminMinioStorageSummaryResponse;
import com.playdata.calen.account.dto.AdminOpsControlResponse;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.config.MinioProperties;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiProvider;
import com.playdata.calen.ledger.ai.LedgerAiFeature;
import com.playdata.calen.ledger.ai.LedgerAiFeatureConfig;
import com.playdata.calen.ledger.ai.LedgerAiFeatureSettings;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import jakarta.annotation.PostConstruct;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

@Service
@RequiredArgsConstructor
public class AdminOpsControlService {

    private static final String SETTINGS_TABLE = "admin_ops_control_settings";
    private static final String AI_API_KEY_ENCRYPTED = "ai.api-key.encrypted";
    private static final String AI_LMSTUDIO_API_KEY_ENCRYPTED = "ai.lmstudio-api-key.encrypted";
    private static final String AI_OPENAI_API_KEY_ENCRYPTED = "ai.openai-api-key.encrypted";
    private static final String AI_PRESET_SECRET_PREFIX = "ai.preset.";
    private static final String AI_ROUTING_CANDIDATE_PREFIX = "ai.routing.candidate.";
    private static final String AI_ROUTING_CONNECTION_PREFIX = "ai.routing.connection.";
    private static final String AI_ROUTING_CONFIGURED = "ai.routing.configured";
    private static final String AI_ROUTING_MODEL_PREFIX = "ai.routing.model.";
    private static final String AI_ROUTING_ENABLED_PREFIX = "ai.routing.enabled.";
    private static final int AI_ROUTING_CANDIDATE_LIMIT = 6;
    private static final int AI_PROBE_MODEL_LIMIT = 50;
    private static final List<LedgerAiFeature> CONNECTABLE_FEATURES = List.of(
            LedgerAiFeature.LEDGER_ANALYSIS,
            LedgerAiFeature.IMAGE_ANALYSIS,
            LedgerAiFeature.EXCEL_IMPORT,
            LedgerAiFeature.DIARY_ASSIST,
            LedgerAiFeature.DIARY_ASSIST_INTENSE
    );

    private final LedgerAiAnalysisProperties aiProperties;
    private final MinioProperties minioProperties;
    private final MinioBackupArchiveService minioBackupArchiveService;
    private final JdbcTemplate jdbcTemplate;
    private final ObjectMapper objectMapper;
    private final AdminOpsSecretCipher adminOpsSecretCipher;
    private volatile String persistenceMessage = "설정 저장소 상태를 아직 확인하지 않았습니다.";

    @PostConstruct
    void initializePersistedSettings() {
        try {
            jdbcTemplate.execute("create table if not exists " + SETTINGS_TABLE + " (setting_key varchar(128) primary key, setting_value varchar(4000), updated_at timestamp default current_timestamp)");
            applyPersistedSettings();
            persistenceMessage = "설정 저장소가 준비되었습니다.";
        } catch (RuntimeException exception) {
            persistenceMessage = "설정 저장소를 준비하지 못했습니다. 변경값은 현재 실행 중인 서버에만 반영될 수 있습니다.";
        }
    }

    public AdminOpsControlResponse getSnapshot() {
        Map<String, ProbeResult> probed = new LinkedHashMap<>();
        return new AdminOpsControlResponse(
                aiControl(),
                probeAiServer(LedgerAiFeature.LEDGER_ANALYSIS, probed),
                probeAiServer(LedgerAiFeature.IMAGE_ANALYSIS, probed),
                probeAiServer(LedgerAiFeature.EXCEL_IMPORT, probed),
                probeDataServer(),
                persistenceMessage,
                probeAiServer(LedgerAiFeature.DIARY_ASSIST, probed),
                probeAiServer(LedgerAiFeature.DIARY_ASSIST_INTENSE, probed)
        );
    }

    /** A live probe result reusable by features that share the same endpoint, model list and key. */
    private record ProbeResult(String featureLabel, AdminAiServerStatusResponse response) {}

    @Transactional
    public AdminOpsControlResponse updateAi(AdminAiControlUpdateRequest request) {
        if (request == null) {
            throw new BadRequestException("AI control request is empty.");
        }
        if (hasText(request.targetFeature())) {
            return updateFeatureAi(request, LedgerAiFeature.from(request.targetFeature()));
        }
        if (request.enabled() != null) {
            aiProperties.setEnabled(request.enabled());
        }
        if (hasText(request.provider())) {
            aiProperties.setProvider(normalizeProvider(request.provider()));
        }
        if (request.model() != null) {
            aiProperties.setModel(request.model().trim());
        }
        if (request.workflowUrl() != null) {
            aiProperties.setWorkflowUrl(requireHttpUrl(request.workflowUrl(), "n8n workflow URL"));
        }
        if (request.apiKeyHeader() != null) {
            aiProperties.setApiKeyHeader(defaultText(request.apiKeyHeader(), "X-TravelLedger-AI-Key"));
        }

        if (request.lmStudioBaseUrl() != null) {
            aiProperties.setLmStudioBaseUrl(requireHttpUrl(request.lmStudioBaseUrl(), "LM Studio URL"));
        }
        if (request.lmStudioChatPath() != null) {
            aiProperties.setLmStudioChatPath(normalizePath(request.lmStudioChatPath(), "chat path"));
        }
        if (request.lmStudioModelsPath() != null) {
            aiProperties.setLmStudioModelsPath(normalizePath(request.lmStudioModelsPath(), "models path"));
        }

        if (request.openAiBaseUrl() != null) {
            aiProperties.setOpenAiBaseUrl(requireHttpUrl(request.openAiBaseUrl(), "OpenAI API URL"));
        }
        if (request.openAiChatPath() != null) {
            aiProperties.setOpenAiChatPath(normalizePath(request.openAiChatPath(), "OpenAI chat path"));
        }
        if (request.openAiModelsPath() != null) {
            aiProperties.setOpenAiModelsPath(normalizePath(request.openAiModelsPath(), "OpenAI models path"));
        }
        applyAiSecrets(request);

        if (request.temperature() != null) {
            double value = request.temperature();
            if (value < 0D || value > 2D) {
                throw new BadRequestException("temperature must be between 0 and 2.");
            }
            aiProperties.setTemperature(value);
        }
        if (request.maxTokens() != null) {
            int value = request.maxTokens();
            if (value < 128 || value > 8192) {
                throw new BadRequestException("max tokens must be between 128 and 8192.");
            }
            aiProperties.setMaxTokens(value);
        }
        if (request.connectTimeoutSeconds() != null) {
            aiProperties.setConnectTimeout(seconds(request.connectTimeoutSeconds(), "연결 제한 시간"));
        }
        if (request.readTimeoutSeconds() != null) {
            aiProperties.setReadTimeout(seconds(request.readTimeoutSeconds(), "응답 제한 시간"));
        }
        if (request.enforceProviderUrlAllowlist() != null) {
            aiProperties.setEnforceProviderUrlAllowlist(request.enforceProviderUrlAllowlist());
        }
        if (request.allowedProviderHosts() != null) {
            aiProperties.setAllowedProviderHosts(request.allowedProviderHosts().trim());
        }
        persistRuntimeSettings(request.presetKey());
        return getSnapshot();
    }

    @Transactional
    public AdminOpsControlResponse updateAiRouting(AdminAiRoutingUpdateRequest request) {
        if (request == null) {
            throw new BadRequestException("AI routing request is empty.");
        }

        List<AdminAiServerCandidateRequest> candidates = normalizeRoutingCandidates(request.candidates());
        Map<String, AdminAiServerCandidateRequest> candidateByKey = new LinkedHashMap<>();
        for (AdminAiServerCandidateRequest candidate : candidates) {
            candidateByKey.put(candidate.presetKey(), candidate);
        }
        Map<String, String> connections = normalizeRoutingConnections(request.featureConnections(), candidateByKey);

        persistRoutingCandidates(candidates);
        persistSetting(AI_ROUTING_CONFIGURED, "true");
        for (LedgerAiFeature feature : List.of(
                LedgerAiFeature.LEDGER_ANALYSIS,
                LedgerAiFeature.IMAGE_ANALYSIS,
                LedgerAiFeature.EXCEL_IMPORT
        )) {
            String presetKey = connections.get(feature.settingKey());
            applyRoutingFeature(feature, presetKey == null ? null : candidateByKey.get(presetKey));
            persistSetting(routingConnectionSettingKey(feature), presetKey == null ? "" : presetKey);
        }
        persistenceMessage = "Settings saved.";
        return getSnapshot();
    }

    /**
     * Validates everything first, then saves shared settings, the server list, secrets and the
     * per-feature connections in one transaction. Live settings change only after commit.
     *
     * @return the number of features connected to a registered server
     */
    @Transactional
    public int updateAiConfig(AdminAiConfigUpdateRequest request) {
        if (request == null) {
            throw new BadRequestException("AI config request is empty.");
        }
        Map<String, String> errors = new LinkedHashMap<>();

        // --- shared settings (null means keep the current value) ---
        AdminAiConfigUpdateRequest.Shared shared = request.shared();
        boolean enabled = aiProperties.isEnabled();
        boolean enforce = aiProperties.isEnforceProviderUrlAllowlist();
        String hosts = aiProperties.getAllowedProviderHosts();
        Duration connect = aiProperties.getConnectTimeout();
        Duration read = aiProperties.getReadTimeout();
        if (shared != null) {
            if (shared.enabled() != null) enabled = shared.enabled();
            if (shared.enforceProviderUrlAllowlist() != null) enforce = shared.enforceProviderUrlAllowlist();
            if (shared.allowedProviderHosts() != null) {
                hosts = shared.allowedProviderHosts().trim();
                if (hosts.length() > 4000) {
                    errors.put("shared.allowedProviderHosts", "허용 호스트는 4000자 이내로 입력해 주세요.");
                }
            }
            if (shared.connectTimeoutSeconds() != null) {
                if (shared.connectTimeoutSeconds() < 1L || shared.connectTimeoutSeconds() > 600L) {
                    errors.put("shared.connectTimeoutSeconds", "1에서 600 사이 정수를 입력해 주세요.");
                } else {
                    connect = Duration.ofSeconds(shared.connectTimeoutSeconds());
                }
            }
            if (shared.readTimeoutSeconds() != null) {
                if (shared.readTimeoutSeconds() < 1L || shared.readTimeoutSeconds() > 600L) {
                    errors.put("shared.readTimeoutSeconds", "1에서 600 사이 정수를 입력해 주세요.");
                } else {
                    read = Duration.ofSeconds(shared.readTimeoutSeconds());
                }
            }
        }

        // --- servers ---
        List<AdminAiServerCandidateRequest> previousServers = routingCandidates();
        boolean serversProvided = request.servers() != null;
        List<AdminAiServerCandidateRequest> servers = new ArrayList<>();
        Map<String, String> newSecrets = new LinkedHashMap<>();
        List<String> clearedSecretKeys = new ArrayList<>();
        if (!serversProvided) {
            servers.addAll(previousServers);
        } else {
            if (request.servers().size() > AI_ROUTING_CANDIDATE_LIMIT) {
                errors.put("servers", "AI 서버는 6개까지 등록할 수 있습니다.");
            }
            java.util.Set<String> keys = new java.util.HashSet<>();
            for (int index = 0; index < Math.min(request.servers().size(), AI_ROUTING_CANDIDATE_LIMIT); index++) {
                AdminAiServerCandidateRequest normalized = validateConfigServer(
                        request.servers().get(index), index, enforce, hosts, keys, errors, newSecrets, clearedSecretKeys);
                if (normalized != null) {
                    servers.add(normalized);
                }
            }
        }
        Map<String, AdminAiServerCandidateRequest> serverByKey = new LinkedHashMap<>();
        servers.forEach(server -> serverByKey.put(server.presetKey(), server));

        // --- features ---
        Map<LedgerAiFeature, AdminAiConfigUpdateRequest.Feature> featureRequests = new LinkedHashMap<>();
        if (request.features() != null) {
            for (Map.Entry<String, AdminAiConfigUpdateRequest.Feature> entry : request.features().entrySet()) {
                LedgerAiFeature feature = CONNECTABLE_FEATURES.stream()
                        .filter(candidate -> candidate.settingKey().equals(entry.getKey()))
                        .findFirst().orElse(null);
                String path = "features." + entry.getKey();
                if (feature == null || entry.getValue() == null) {
                    errors.put(path, "지원하지 않는 기능입니다.");
                    continue;
                }
                AdminAiConfigUpdateRequest.Feature value = entry.getValue();
                String source = value.source() == null ? "" : value.source().trim().toUpperCase(java.util.Locale.ROOT);
                if (!List.of("SERVER", "KEEP", "NONE").contains(source)) {
                    errors.put(path + ".source", "연결 방식을 확인해 주세요.");
                    continue;
                }
                if ("SERVER".equals(source) && (!hasText(value.serverKey()) || !serverByKey.containsKey(value.serverKey().trim()))) {
                    errors.put(path + ".serverKey", "AI 서버를 선택해 주세요.");
                }
                if ("KEEP".equals(source) && readSetting(routingConnectionSettingKey(feature)).filter(this::hasText).isPresent()) {
                    errors.put(path + ".source", "기존 설정 유지는 서버에 연결되지 않은 기능에만 쓸 수 있습니다.");
                }
                if (value.model() != null && value.model().trim().length() > 200) {
                    errors.put(path + ".model", "모델 이름은 200자 이내로 입력해 주세요.");
                }
                featureRequests.put(feature, new AdminAiConfigUpdateRequest.Feature(
                        source, value.serverKey() == null ? null : value.serverKey().trim(),
                        value.model() == null ? "" : value.model().trim(), value.enabled()));
            }
        }
        if (!errors.isEmpty()) {
            throw new AdminAiConfigValidationException(errors);
        }

        // --- secrets ---
        for (String key : clearedSecretKeys) {
            AdminAiServerCandidateRequest server = serverByKey.get(key);
            deleteSetting(presetSecretSettingKey(key, featureSecretType(normalizeFeatureProvider(server.provider()))));
        }
        for (Map.Entry<String, String> entry : newSecrets.entrySet()) {
            AdminAiServerCandidateRequest server = serverByKey.get(entry.getKey());
            persistEncryptedSetting(presetSecretSettingKey(entry.getKey(), featureSecretType(normalizeFeatureProvider(server.provider()))), entry.getValue());
        }
        if (serversProvided) {
            for (AdminAiServerCandidateRequest previous : previousServers) {
                if (!serverByKey.containsKey(previous.presetKey())) {
                    deletePresetSecrets(previous.presetKey());
                }
            }
        }

        // --- candidates and connections ---
        persistRoutingCandidates(servers);
        persistSetting(AI_ROUTING_CONFIGURED, "true");
        Map<LedgerAiFeature, LedgerAiFeatureSettings> pendingFeatures = new LinkedHashMap<>();
        int connected = 0;
        for (Map.Entry<LedgerAiFeature, AdminAiConfigUpdateRequest.Feature> entry : featureRequests.entrySet()) {
            LedgerAiFeature feature = entry.getKey();
            AdminAiConfigUpdateRequest.Feature value = entry.getValue();
            LedgerAiFeatureSettings current = aiProperties.featureSettings(feature);
            LedgerAiFeatureSettings next = new LedgerAiFeatureSettings();
            copyFeatureSettings(current, next);
            boolean featureEnabled;
            switch (value.source()) {
                case "SERVER" -> {
                    AdminAiServerCandidateRequest server = serverByKey.get(value.serverKey());
                    LedgerAiProvider provider = normalizeFeatureProvider(server.provider());
                    next.setProvider(provider.name().toLowerCase(java.util.Locale.ROOT));
                    next.setModel(hasText(value.model()) ? value.model() : server.model());
                    next.setBaseUrl(server.baseUrl());
                    next.setChatPath(server.chatPath());
                    next.setModelsPath(server.modelsPath());
                    next.setTemperature(server.temperature());
                    next.setMaxTokens(server.maxTokens());
                    String secret = newSecrets.containsKey(server.presetKey())
                            ? newSecrets.get(server.presetKey())
                            : clearedSecretKeys.contains(server.presetKey()) ? ""
                            : readPresetSecret(server.presetKey(), featureSecretType(provider)).orElse("");
                    next.setApiKey(secret);
                    featureEnabled = value.enabled() == null || value.enabled();
                    connected++;
                }
                case "NONE" -> featureEnabled = false;
                default -> {
                    if (hasText(value.model())) {
                        next.setModel(value.model());
                    }
                    featureEnabled = value.enabled() == null ? current.isEnabled() : value.enabled();
                }
            }
            next.setEnabled(featureEnabled);
            persistSetting(routingConnectionSettingKey(feature), "SERVER".equals(value.source()) ? value.serverKey() : "");
            persistSetting(AI_ROUTING_MODEL_PREFIX + feature.settingKey(), "NONE".equals(value.source()) ? "" : value.model());
            persistSetting(AI_ROUTING_ENABLED_PREFIX + feature.settingKey(), Boolean.toString(featureEnabled));
            persistFeatureSettings(feature, next);
            pendingFeatures.put(feature, next);
        }
        // A feature the request does not mention keeps its settings, but must not point at a removed server.
        for (LedgerAiFeature feature : CONNECTABLE_FEATURES) {
            if (featureRequests.containsKey(feature)) {
                continue;
            }
            String connection = readSetting(routingConnectionSettingKey(feature)).orElse("");
            if (hasText(connection) && !serverByKey.containsKey(connection)) {
                persistSetting(routingConnectionSettingKey(feature), "");
            }
        }

        // --- shared settings rows ---
        persistSetting("ai.enabled", Boolean.toString(enabled));
        persistSetting("ai.enforce-provider-url-allowlist", Boolean.toString(enforce));
        persistSetting("ai.allowed-provider-hosts", hosts);
        persistSetting("ai.connect-timeout-seconds", Long.toString(connect.toSeconds()));
        persistSetting("ai.read-timeout-seconds", Long.toString(read.toSeconds()));

        // --- live settings only after commit ---
        final boolean liveEnabled = enabled;
        final boolean liveEnforce = enforce;
        final String liveHosts = hosts;
        final Duration liveConnect = connect;
        final Duration liveRead = read;
        Runnable applyLive = () -> {
            aiProperties.setEnabled(liveEnabled);
            aiProperties.setEnforceProviderUrlAllowlist(liveEnforce);
            aiProperties.setAllowedProviderHosts(liveHosts);
            aiProperties.setConnectTimeout(liveConnect);
            aiProperties.setReadTimeout(liveRead);
            pendingFeatures.forEach((feature, settings) -> copyFeatureSettings(settings, aiProperties.featureSettings(feature)));
        };
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { applyLive.run(); }
            });
        } else {
            applyLive.run();
        }
        persistenceMessage = "Settings saved.";
        return connected;
    }

    private AdminAiServerCandidateRequest validateConfigServer(
            AdminAiConfigUpdateRequest.Server server,
            int index,
            boolean enforce,
            String hosts,
            java.util.Set<String> keys,
            Map<String, String> errors,
            Map<String, String> newSecrets,
            List<String> clearedSecretKeys
    ) {
        String path = "servers[" + index + "]";
        if (server == null) {
            errors.put(path, "서버 정보를 확인해 주세요.");
            return null;
        }
        int before = errors.size();
        String presetKey = null;
        if (!hasText(server.presetKey()) || server.presetKey().trim().length() > 2048) {
            errors.put(path + ".presetKey", "서버 키를 확인해 주세요.");
        } else {
            presetKey = server.presetKey().trim();
            if (!keys.add(presetKey)) {
                errors.put(path + ".presetKey", "같은 서버 키가 이미 있습니다.");
            }
        }
        String title = server.title() == null ? "" : server.title().trim();
        if (title.isEmpty()) {
            errors.put(path + ".title", "서버 이름을 입력해 주세요.");
        } else if (title.length() > 120) {
            errors.put(path + ".title", "서버 이름은 120자 이내로 입력해 주세요.");
        }
        LedgerAiProvider provider = LedgerAiProvider.from(server.provider());
        if (provider == LedgerAiProvider.N8N) {
            errors.put(path + ".provider", "LM Studio, OpenAI, Ollama 중에서 선택해 주세요.");
        }
        String model = server.model() == null ? "" : server.model().trim();
        if (model.isEmpty() || model.length() > 200) {
            errors.put(path + ".model", "모델 이름을 입력해 주세요.");
        } else if (provider == LedgerAiProvider.OPENAI && "auto".equalsIgnoreCase(model)) {
            errors.put(path + ".model", "OpenAI는 auto 대신 모델 이름을 정확히 입력해야 합니다.");
        }
        String baseUrl = server.baseUrl() == null ? "" : server.baseUrl().trim();
        if (!isPlainHttpUrl(baseUrl)) {
            errors.put(path + ".baseUrl", "http:// 또는 https:// 주소를 입력해 주세요.");
        } else if (enforce && !LedgerAiAnalysisProperties.isHostAllowed(baseUrl, hosts)) {
            errors.put(path + ".baseUrl", "허용 호스트 목록에 없는 주소입니다.");
        }
        if (!isSafeConfigPath(server.chatPath())) {
            errors.put(path + ".chatPath", "/로 시작하는 경로를 입력해 주세요.");
        }
        if (!isSafeConfigPath(server.modelsPath())) {
            errors.put(path + ".modelsPath", "/로 시작하는 경로를 입력해 주세요.");
        }
        if (server.temperature() != null && (server.temperature().isNaN() || server.temperature() < 0D || server.temperature() > 2D)) {
            errors.put(path + ".temperature", "0에서 2 사이 숫자를 입력해 주세요.");
        }
        if (server.maxTokens() != null && (server.maxTokens() < 128 || server.maxTokens() > 8192)) {
            errors.put(path + ".maxTokens", "128에서 8192 사이 정수를 입력해 주세요.");
        }
        String apiKey = server.apiKey() == null ? null : server.apiKey().trim();
        if (apiKey != null && apiKey.isEmpty()) {
            apiKey = null;
        }
        boolean clear = Boolean.TRUE.equals(server.clearApiKey());
        if (apiKey != null && apiKey.length() > 4000) {
            errors.put(path + ".apiKey", "API 키는 4000자 이내로 입력해 주세요.");
        }
        if (apiKey != null && clear) {
            errors.put(path + ".apiKey", "API 키와 저장된 키 삭제를 함께 선택할 수 없습니다.");
        }
        if (errors.size() > before) {
            return null;
        }
        AdminAiServerCandidateRequest normalized;
        try {
            normalized = normalizeRoutingCandidate(new AdminAiServerCandidateRequest(
                    presetKey, title, server.provider(), model, baseUrl,
                    server.chatPath(), server.modelsPath(), server.temperature(), server.maxTokens()));
        } catch (BadRequestException exception) {
            errors.put(path, "서버 설정을 확인해 주세요.");
            return null;
        }
        if (apiKey != null) {
            newSecrets.put(presetKey, apiKey);
        } else if (clear) {
            clearedSecretKeys.add(presetKey);
        }
        return normalized;
    }

    private boolean isPlainHttpUrl(String value) {
        if (!hasText(value)) {
            return false;
        }
        try {
            URI uri = URI.create(value.trim());
            String scheme = uri.getScheme();
            return ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                    && hasText(uri.getHost()) && !hasText(uri.getUserInfo());
        } catch (IllegalArgumentException exception) {
            return false;
        }
    }

    private boolean isSafeConfigPath(String value) {
        if (value == null) {
            return false;
        }
        String path = value.trim();
        return path.startsWith("/") && !path.startsWith("//") && !path.contains("\\")
                && !path.contains("?") && !path.contains("#") && path.indexOf('\r') < 0 && path.indexOf('\n') < 0;
    }

    private void copyFeatureSettings(LedgerAiFeatureSettings from, LedgerAiFeatureSettings to) {
        to.setProvider(from.getProvider());
        to.setModel(from.getModel());
        to.setBaseUrl(from.getBaseUrl());
        to.setChatPath(from.getChatPath());
        to.setModelsPath(from.getModelsPath());
        to.setApiKey(from.getApiKey());
        to.setTemperature(from.getTemperature());
        to.setMaxTokens(from.getMaxTokens());
        to.setEnabled(from.isEnabled());
    }

    /**
     * Tests one server definition without saving it. Disallowed hosts are refused without any network
     * request, and redirects are never followed so the allowlist cannot be bypassed.
     */
    public AdminAiServerStatusResponse probeAiCandidate(AdminAiProbeRequest request) {
        if (request == null) {
            throw new BadRequestException("AI probe request is empty.");
        }
        LedgerAiProvider provider = normalizeFeatureProvider(request.provider());
        String providerName = provider.name().toLowerCase(java.util.Locale.ROOT);
        String baseUrl = request.baseUrl() == null ? "" : request.baseUrl().trim();
        if (!isPlainHttpUrl(baseUrl)) {
            throw new BadRequestException("Server URL must be a valid http(s) URL.");
        }
        String modelsPath = normalizePath(request.modelsPath(), "models path");
        boolean enforce = request.enforceProviderUrlAllowlist() == null ? aiProperties.isEnforceProviderUrlAllowlist() : request.enforceProviderUrlAllowlist();
        String hosts = request.allowedProviderHosts() == null ? aiProperties.getAllowedProviderHosts() : request.allowedProviderHosts().trim();
        if (enforce && !LedgerAiAnalysisProperties.isHostAllowed(baseUrl, hosts)) {
            return new AdminAiServerStatusResponse(false, providerName, baseUrl, modelsPath, 0L, List.of(), "허용 호스트 목록에 없는 주소입니다.");
        }
        String apiKey = hasText(request.apiKey()) ? request.apiKey().trim() : null;
        String presetKey = normalizePresetKey(request.presetKey());
        if (apiKey == null && presetKey != null) {
            apiKey = readPresetSecret(presetKey, featureSecretType(provider)).filter(this::hasText).orElse(null);
        }

        long started = System.nanoTime();
        try {
            Duration read = Duration.ofSeconds(Math.min(Math.max(aiProperties.getReadTimeout().toSeconds(), 3L), 15L));
            RestClient client = createProbeClient(baseUrl, aiProperties.getConnectTimeout(), read);
            RestClient.RequestHeadersSpec<?> spec = client.get().uri(modelsPath).accept(MediaType.APPLICATION_JSON);
            if (apiKey != null) {
                spec = spec.header("Authorization", "Bearer " + apiKey);
            }
            ResponseEntity<String> response = spec.retrieve().toEntity(String.class);
            long elapsedMillis = (System.nanoTime() - started) / 1_000_000L;
            if (!response.getStatusCode().is2xxSuccessful()) {
                return new AdminAiServerStatusResponse(false, providerName, baseUrl, modelsPath, elapsedMillis, List.of(), safeMessage(
                        new IllegalStateException("HTTP " + response.getStatusCode().value() + " (redirects are not followed)")));
            }
            List<String> models = extractModels(response.getBody(), AI_PROBE_MODEL_LIMIT);
            return new AdminAiServerStatusResponse(true, providerName, baseUrl, modelsPath, elapsedMillis, models,
                    models.isEmpty() ? "Server responded, but model list is empty." : "Server responded normally.");
        } catch (RestClientResponseException exception) {
            long elapsedMillis = (System.nanoTime() - started) / 1_000_000L;
            return new AdminAiServerStatusResponse(false, providerName, baseUrl, modelsPath, elapsedMillis, List.of(),
                    "HTTP " + exception.getStatusCode().value() + " from AI server.");
        } catch (RuntimeException exception) {
            long elapsedMillis = (System.nanoTime() - started) / 1_000_000L;
            return new AdminAiServerStatusResponse(false, providerName, baseUrl, modelsPath, elapsedMillis, List.of(), safeMessage(exception));
        }
    }

    /** Test hook; probes never follow redirects. */
    protected RestClient createProbeClient(String baseUrl, Duration connectTimeout, Duration readTimeout) {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory() {
            @Override
            protected void prepareConnection(HttpURLConnection connection, String httpMethod) throws IOException {
                super.prepareConnection(connection, httpMethod);
                connection.setInstanceFollowRedirects(false);
            }
        };
        requestFactory.setConnectTimeout(connectTimeout);
        requestFactory.setReadTimeout(readTimeout);
        return RestClient.builder().baseUrl(baseUrl).requestFactory(requestFactory).build();
    }

    /**
     * Stores one reusable server-profile credential without changing feature routing.
     * Profiles are separated by their opaque key, not endpoint or model, so the
     * same server can legitimately be registered with different API credentials.
     */
    @Transactional
    public AdminAiServerProfileSaveResponse updateAiServerProfileSecret(AdminAiServerProfileSecretUpdateRequest request) {
        if (request == null) {
            throw new BadRequestException("AI server profile request is empty.");
        }
        String presetKey = normalizePresetKey(request.presetKey());
        if (presetKey == null) {
            throw new BadRequestException("AI server profile key is required.");
        }
        LedgerAiProvider provider = normalizeFeatureProvider(request.provider());
        String hosts = request.allowedProviderHosts() == null ? aiProperties.getAllowedProviderHosts() : request.allowedProviderHosts().trim();
        if (hosts != null && hosts.length() > 4000) throw new BadRequestException("허용 호스트는 4000자 이내로 입력해 주세요.");
        boolean enforce = request.enforceProviderUrlAllowlist() == null ? aiProperties.isEnforceProviderUrlAllowlist() : request.enforceProviderUrlAllowlist();
        boolean enabled = request.enabled() == null ? aiProperties.isEnabled() : request.enabled();
        Duration connect = request.connectTimeoutSeconds() == null ? aiProperties.getConnectTimeout() : seconds(request.connectTimeoutSeconds(), "연결 제한 시간");
        Duration read = request.readTimeoutSeconds() == null ? aiProperties.getReadTimeout() : seconds(request.readTimeoutSeconds(), "응답 제한 시간");
        String secret = switch (provider) {
            case OPENAI -> request.openAiApiKey();
            case LMSTUDIO -> request.lmStudioApiKey();
            case OLLAMA -> request.ollamaApiKey();
            case N8N -> null;
        };
        Boolean clearSecret = switch (provider) {
            case OPENAI -> request.clearOpenAiApiKey();
            case LMSTUDIO -> request.clearLmStudioApiKey();
            case OLLAMA -> request.clearOllamaApiKey();
            case N8N -> false;
        };
        String settingKey = presetSecretSettingKey(presetKey, featureSecretType(provider));
        if (Boolean.TRUE.equals(clearSecret)) {
            deleteSetting(settingKey);
        } else if (hasText(secret)) {
            persistEncryptedSetting(settingKey, secret.trim());
        }
        if (request.allowedProviderHosts() != null) persistSetting("ai.allowed-provider-hosts", hosts);
        if (request.enforceProviderUrlAllowlist() != null) persistSetting("ai.enforce-provider-url-allowlist", Boolean.toString(enforce));
        if (request.connectTimeoutSeconds() != null) persistSetting("ai.connect-timeout-seconds", Long.toString(connect.toSeconds()));
        if (request.readTimeoutSeconds() != null) persistSetting("ai.read-timeout-seconds", Long.toString(read.toSeconds()));
        if (request.enabled() != null) persistSetting("ai.enabled", Boolean.toString(enabled));
        boolean configured = readPresetSecret(presetKey, featureSecretType(provider)).filter(this::hasText).isPresent();
        if (hasText(secret) && !Boolean.TRUE.equals(clearSecret) && !configured) {
            throw new IllegalStateException("AI server credential could not be verified after saving.");
        }
        Runnable applySharedSettings = () -> {
            if (request.allowedProviderHosts() != null) aiProperties.setAllowedProviderHosts(hosts);
            if (request.enforceProviderUrlAllowlist() != null) aiProperties.setEnforceProviderUrlAllowlist(enforce);
            if (request.connectTimeoutSeconds() != null) aiProperties.setConnectTimeout(connect);
            if (request.readTimeoutSeconds() != null) aiProperties.setReadTimeout(read);
            if (request.enabled() != null) aiProperties.setEnabled(enabled);
        };
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { applySharedSettings.run(); }
            });
        } else applySharedSettings.run();
        persistenceMessage = "AI server profile saved.";
        return new AdminAiServerProfileSaveResponse(configured, enforce, hosts, connect.toSeconds(), read.toSeconds(), enabled);
    }

    private List<AdminAiServerCandidateRequest> normalizeRoutingCandidates(List<AdminAiServerCandidateRequest> requested) {
        List<AdminAiServerCandidateRequest> result = new ArrayList<>();
        if (requested == null) {
            return result;
        }
        if (requested.size() > AI_ROUTING_CANDIDATE_LIMIT) {
            throw new BadRequestException("AI routing supports up to six candidate servers.");
        }
        Map<String, Boolean> keys = new LinkedHashMap<>();
        for (AdminAiServerCandidateRequest candidate : requested) {
            if (candidate == null) {
                throw new BadRequestException("AI routing candidate is invalid.");
            }
            AdminAiServerCandidateRequest normalized = normalizeRoutingCandidate(candidate);
            if (keys.putIfAbsent(normalized.presetKey(), Boolean.TRUE) != null) {
                throw new BadRequestException("AI routing candidate keys must be unique.");
            }
            result.add(normalized);
        }
        return result;
    }

    private AdminAiServerCandidateRequest normalizeRoutingCandidate(AdminAiServerCandidateRequest candidate) {
        String presetKey = normalizePresetKey(candidate.presetKey());
        if (presetKey == null) {
            throw new BadRequestException("AI routing candidate key is required.");
        }
        LedgerAiProvider provider = normalizeFeatureProvider(candidate.provider());
        String title = requireText(candidate.title(), "AI routing candidate name", 120);
        String model = requireText(candidate.model(), "AI routing candidate model", 200);
        String baseUrl = requireHttpUrl(candidate.baseUrl(), providerLabel(provider) + " URL");
        if (!hasText(baseUrl)) {
            throw new BadRequestException(providerLabel(provider) + " URL is required.");
        }
        String chatPath = normalizePath(candidate.chatPath(), "chat path");
        String modelsPath = normalizePath(candidate.modelsPath(), "models path");
        double temperature = candidate.temperature() == null ? aiProperties.getTemperature() : candidate.temperature();
        if (temperature < 0D || temperature > 2D) {
            throw new BadRequestException("temperature must be between 0 and 2.");
        }
        int maxTokens = candidate.maxTokens() == null ? aiProperties.getMaxTokens() : candidate.maxTokens();
        if (maxTokens < 128 || maxTokens > 8192) {
            throw new BadRequestException("max tokens must be between 128 and 8192.");
        }
        return new AdminAiServerCandidateRequest(
                presetKey,
                title,
                provider.name().toLowerCase(java.util.Locale.ROOT),
                model,
                baseUrl,
                chatPath,
                modelsPath,
                temperature,
                maxTokens
        );
    }

    private Map<String, String> normalizeRoutingConnections(
            Map<String, String> requested,
            Map<String, AdminAiServerCandidateRequest> candidates
    ) {
        Map<String, String> result = new LinkedHashMap<>();
        for (LedgerAiFeature feature : List.of(
                LedgerAiFeature.LEDGER_ANALYSIS,
                LedgerAiFeature.IMAGE_ANALYSIS,
                LedgerAiFeature.EXCEL_IMPORT
        )) {
            String raw = requested == null ? null : requested.get(feature.settingKey());
            String presetKey = hasText(raw) ? raw.trim() : "";
            if (hasText(presetKey) && !candidates.containsKey(presetKey)) {
                throw new BadRequestException(featureLabel(feature) + " must be connected to a candidate server.");
            }
            result.put(feature.settingKey(), presetKey);
        }
        return result;
    }

    private void applyRoutingFeature(LedgerAiFeature feature, AdminAiServerCandidateRequest candidate) {
        LedgerAiFeatureSettings settings = aiProperties.featureSettings(feature);
        if (candidate == null) {
            settings.setEnabled(false);
            persistFeatureSettings(feature, settings);
            return;
        }
        LedgerAiProvider provider = normalizeFeatureProvider(candidate.provider());
        settings.setEnabled(true);
        settings.setProvider(provider.name().toLowerCase(java.util.Locale.ROOT));
        settings.setModel(candidate.model());
        settings.setBaseUrl(candidate.baseUrl());
        settings.setChatPath(candidate.chatPath());
        settings.setModelsPath(candidate.modelsPath());
        settings.setTemperature(candidate.temperature());
        settings.setMaxTokens(candidate.maxTokens());
        settings.setApiKey(readPresetSecret(candidate.presetKey(), featureSecretType(provider)).orElse(""));
        persistFeatureSettings(feature, settings);
    }
    private AdminOpsControlResponse updateFeatureAi(AdminAiControlUpdateRequest request, LedgerAiFeature feature) {
        if (request.enabled() != null) {
            aiProperties.setEnabled(request.enabled());
        }
        applySharedAiSafetySettings(request);
        LedgerAiProvider provider = normalizeFeatureProvider(request.provider());
        LedgerAiFeatureSettings settings = aiProperties.featureSettings(feature);
        settings.setEnabled(true);
        settings.setProvider(provider.name().toLowerCase(java.util.Locale.ROOT));
        if (request.model() != null) {
            settings.setModel(request.model().trim());
        }
        String baseUrl = featureBaseUrl(request, provider);
        if (baseUrl != null) {
            settings.setBaseUrl(requireHttpUrl(baseUrl, providerLabel(provider) + " URL"));
        }
        String chatPath = featureChatPath(request, provider);
        if (chatPath != null) {
            settings.setChatPath(normalizePath(chatPath, "chat path"));
        }
        String modelsPath = featureModelsPath(request, provider);
        if (modelsPath != null) {
            settings.setModelsPath(normalizePath(modelsPath, "models path"));
        }
        if (request.temperature() != null) {
            double value = request.temperature();
            if (value < 0D || value > 2D) {
                throw new BadRequestException("temperature must be between 0 and 2.");
            }
            settings.setTemperature(value);
        }
        if (request.maxTokens() != null) {
            int value = request.maxTokens();
            if (value < 128 || value > 8192) {
                throw new BadRequestException("max tokens must be between 128 and 8192.");
            }
            settings.setMaxTokens(value);
        }
        applyFeatureSecret(request, provider, settings);
        persistRuntimeSettings(request.presetKey());
        persistFeaturePresetSecret(request.presetKey(), provider, settings.getApiKey());
        deleteSetting(routingConnectionSettingKey(feature));
        return getSnapshot();
    }

    private void applySharedAiSafetySettings(AdminAiControlUpdateRequest request) {
        if (request.connectTimeoutSeconds() != null) {
            aiProperties.setConnectTimeout(seconds(request.connectTimeoutSeconds(), "connection timeout"));
        }
        if (request.readTimeoutSeconds() != null) {
            aiProperties.setReadTimeout(seconds(request.readTimeoutSeconds(), "response timeout"));
        }
        if (request.enforceProviderUrlAllowlist() != null) {
            aiProperties.setEnforceProviderUrlAllowlist(request.enforceProviderUrlAllowlist());
        }
        if (request.allowedProviderHosts() != null) {
            aiProperties.setAllowedProviderHosts(request.allowedProviderHosts().trim());
        }
    }

    private LedgerAiProvider normalizeFeatureProvider(String value) {
        LedgerAiProvider provider = LedgerAiProvider.from(value);
        if (provider == LedgerAiProvider.N8N) {
            throw new BadRequestException("AI feature provider must be OpenAI API, LM Studio, or Ollama.");
        }
        return provider;
    }

    private String featureBaseUrl(AdminAiControlUpdateRequest request, LedgerAiProvider provider) {
        return switch (provider) {
            case OPENAI -> request.openAiBaseUrl();
            case LMSTUDIO -> request.lmStudioBaseUrl();
            case OLLAMA -> request.ollamaBaseUrl();
            case N8N -> null;
        };
    }

    private String featureChatPath(AdminAiControlUpdateRequest request, LedgerAiProvider provider) {
        return switch (provider) {
            case OPENAI -> request.openAiChatPath();
            case LMSTUDIO -> request.lmStudioChatPath();
            case OLLAMA -> request.ollamaChatPath();
            case N8N -> null;
        };
    }

    private String featureModelsPath(AdminAiControlUpdateRequest request, LedgerAiProvider provider) {
        return switch (provider) {
            case OPENAI -> request.openAiModelsPath();
            case LMSTUDIO -> request.lmStudioModelsPath();
            case OLLAMA -> request.ollamaModelsPath();
            case N8N -> null;
        };
    }

    private void applyFeatureSecret(AdminAiControlUpdateRequest request, LedgerAiProvider provider, LedgerAiFeatureSettings settings) {
        Boolean clear = switch (provider) {
            case OPENAI -> request.clearOpenAiApiKey();
            case LMSTUDIO -> request.clearLmStudioApiKey();
            case OLLAMA -> request.clearOllamaApiKey();
            case N8N -> false;
        };
        String supplied = switch (provider) {
            case OPENAI -> request.openAiApiKey();
            case LMSTUDIO -> request.lmStudioApiKey();
            case OLLAMA -> request.ollamaApiKey();
            case N8N -> "";
        };
        if (Boolean.TRUE.equals(clear)) {
            settings.setApiKey("");
            return;
        }
        if (hasText(supplied)) {
            settings.setApiKey(supplied.trim());
            return;
        }

        String presetKey = normalizePresetKey(request.presetKey());
        if (presetKey != null) {
            settings.setApiKey(readPresetSecret(presetKey, featureSecretType(provider)).orElse(""));
            return;
        }
        if (!Boolean.TRUE.equals(request.reuseExistingSecrets())) {
            settings.setApiKey("");
        }
    }

    private void persistFeaturePresetSecret(String rawPresetKey, LedgerAiProvider provider, String value) {
        String presetKey = normalizePresetKey(rawPresetKey);
        if (presetKey == null) {
            return;
        }
        persistEncryptedSetting(presetSecretSettingKey(presetKey, featureSecretType(provider)), value);
    }

    private String featureSecretType(LedgerAiProvider provider) {
        return switch (provider) {
            case OPENAI -> "openai-api-key";
            case LMSTUDIO -> "lmstudio-api-key";
            case OLLAMA -> "ollama-api-key";
            case N8N -> "api-key";
        };
    }

    private String providerLabel(LedgerAiProvider provider) {
        return switch (provider) {
            case OPENAI -> "OpenAI API";
            case LMSTUDIO -> "LM Studio";
            case OLLAMA -> "Ollama";
            case N8N -> "n8n";
        };
    }
    @Transactional
    public AdminOpsControlResponse updateDataStorage(AdminDataStorageControlUpdateRequest request) {
        if (request == null || request.minioStorageCapacityBytes() == null) {
            throw new BadRequestException("MinIO storage capacity is required.");
        }
        long capacityBytes = request.minioStorageCapacityBytes();
        if (capacityBytes < 0L) {
            throw new BadRequestException("MinIO storage capacity must be 0 or greater.");
        }
        if (capacityBytes > 1_125_899_906_842_624L) {
            throw new BadRequestException("MinIO storage capacity must be 1 PB or less.");
        }
        minioProperties.setStorageCapacityBytes(capacityBytes);
        persistRuntimeSettings();
        return getSnapshot();
    }

    private void applyAiSecrets(AdminAiControlUpdateRequest request) {
        String presetKey = normalizePresetKey(request.presetKey());
        applySecret(request.clearApiKey(), request.apiKey(), request.reuseExistingSecrets(), presetKey, "api-key", aiProperties::setApiKey);
        applySecret(request.clearLmStudioApiKey(), request.lmStudioApiKey(), request.reuseExistingSecrets(), presetKey, "lmstudio-api-key", aiProperties::setLmStudioApiKey);
        applySecret(request.clearOpenAiApiKey(), request.openAiApiKey(), request.reuseExistingSecrets(), presetKey, "openai-api-key", aiProperties::setOpenAiApiKey);
    }

    private void applySecret(
            Boolean clearRequested,
            String suppliedValue,
            Boolean reuseExistingSecret,
            String presetKey,
            String secretType,
            java.util.function.Consumer<String> setter
    ) {
        if (Boolean.TRUE.equals(clearRequested)) {
            setter.accept("");
            return;
        }
        if (hasText(suppliedValue)) {
            setter.accept(suppliedValue.trim());
            return;
        }
        if (Boolean.TRUE.equals(reuseExistingSecret)) {
            return;
        }
        if (presetKey != null) {
            setter.accept(readPresetSecret(presetKey, secretType).orElse(""));
        }
    }

    private Optional<String> readPresetSecret(String presetKey, String secretType) {
        return readEncryptedSetting(presetSecretSettingKey(presetKey, secretType));
    }

    private void persistPresetSecrets(String rawPresetKey) {
        String presetKey = normalizePresetKey(rawPresetKey);
        if (presetKey == null) {
            return;
        }
        persistEncryptedSetting(presetSecretSettingKey(presetKey, "api-key"), aiProperties.getApiKey());
        persistEncryptedSetting(presetSecretSettingKey(presetKey, "lmstudio-api-key"), aiProperties.getLmStudioApiKey());
        persistEncryptedSetting(presetSecretSettingKey(presetKey, "openai-api-key"), aiProperties.getOpenAiApiKey());
    }

    public void deletePresetSecrets(String rawPresetKey) {
        String presetKey = normalizePresetKey(rawPresetKey);
        if (presetKey == null) {
            return;
        }
        deleteSetting(presetSecretSettingKey(presetKey, "api-key"));
        deleteSetting(presetSecretSettingKey(presetKey, "lmstudio-api-key"));
        deleteSetting(presetSecretSettingKey(presetKey, "openai-api-key"));
        deleteSetting(presetSecretSettingKey(presetKey, "ollama-api-key"));
    }

    private void restoreEncryptedSetting(Map<String, String> settings, String settingKey, java.util.function.Consumer<String> setter) {
        String encrypted = settings.get(settingKey);
        if (encrypted == null || encrypted.isBlank()) {
            return;
        }
        adminOpsSecretCipher.decrypt(encrypted).ifPresent(setter);
    }

    private Optional<String> readEncryptedSetting(String settingKey) {
        try {
            String encrypted = jdbcTemplate.query(
                    "select setting_value from " + SETTINGS_TABLE + " where setting_key = ?",
                    resultSet -> resultSet.next() ? resultSet.getString(1) : null,
                    settingKey
            );
            return adminOpsSecretCipher.decrypt(encrypted);
        } catch (RuntimeException exception) {
            return Optional.empty();
        }
    }

    private void persistEncryptedSetting(String settingKey, String plaintext) {
        if (!hasText(plaintext)) {
            deleteSetting(settingKey);
            return;
        }
        persistSetting(settingKey, adminOpsSecretCipher.encrypt(plaintext.trim()));
    }

    private void deleteSetting(String settingKey) {
        jdbcTemplate.update("delete from " + SETTINGS_TABLE + " where setting_key = ?", settingKey);
    }

    private String normalizePresetKey(String value) {
        if (!hasText(value)) {
            return null;
        }
        String normalized = value.trim();
        if (normalized.length() > 2048) {
            throw new BadRequestException("AI server preset key is too long.");
        }
        return normalized;
    }

    private String presetSecretSettingKey(String presetKey, String secretType) {
        return AI_PRESET_SECRET_PREFIX + sha256(presetKey) + "." + secretType;
    }

    private void persistRoutingCandidates(List<AdminAiServerCandidateRequest> candidates) {
        for (int index = 0; index < AI_ROUTING_CANDIDATE_LIMIT; index++) {
            String key = routingCandidateSettingKey(index);
            if (index < candidates.size()) {
                persistSetting(key, serializeRoutingCandidate(candidates.get(index)));
            } else {
                deleteSetting(key);
            }
        }
    }

    private List<AdminAiServerCandidateRequest> routingCandidates() {
        List<AdminAiServerCandidateRequest> result = new ArrayList<>();
        for (int index = 0; index < AI_ROUTING_CANDIDATE_LIMIT; index++) {
            readSetting(routingCandidateSettingKey(index))
                    .flatMap(this::deserializeRoutingCandidate)
                    .ifPresent(result::add);
        }
        return result;
    }

    private List<AdminAiServerCandidateResponse> routingCandidateResponses() {
        return routingCandidates().stream()
                .map(candidate -> {
                    LedgerAiProvider provider = normalizeFeatureProvider(candidate.provider());
                    boolean apiKeyConfigured = readPresetSecret(candidate.presetKey(), featureSecretType(provider))
                            .map(this::hasText)
                            .orElse(false);
                    return new AdminAiServerCandidateResponse(
                            candidate.presetKey(),
                            candidate.title(),
                            candidate.provider(),
                            candidate.model(),
                            candidate.baseUrl(),
                            candidate.chatPath(),
                            candidate.modelsPath(),
                            candidate.temperature(),
                            candidate.maxTokens(),
                            apiKeyConfigured
                    );
                })
                .toList();
    }

    private Map<String, String> routingConnections() {
        Map<String, String> result = new LinkedHashMap<>();
        for (LedgerAiFeature feature : List.of(
                LedgerAiFeature.LEDGER_ANALYSIS,
                LedgerAiFeature.IMAGE_ANALYSIS,
                LedgerAiFeature.EXCEL_IMPORT
        )) {
            result.put(feature.settingKey(), readSetting(routingConnectionSettingKey(feature)).orElse(""));
        }
        return result;
    }

    /** Every connectable feature, including both diary connections; the legacy three-feature view is kept above. */
    private Map<String, String> allRoutingConnections() {
        Map<String, String> result = routingConnections();
        for (LedgerAiFeature feature : List.of(LedgerAiFeature.DIARY_ASSIST, LedgerAiFeature.DIARY_ASSIST_INTENSE)) {
            result.put(feature.settingKey(), readSetting(routingConnectionSettingKey(feature)).orElse(""));
        }
        return result;
    }

    private Map<String, String> featureModelOverrides() {
        Map<String, String> result = new LinkedHashMap<>();
        for (LedgerAiFeature feature : CONNECTABLE_FEATURES) {
            result.put(feature.settingKey(), readSetting(AI_ROUTING_MODEL_PREFIX + feature.settingKey()).orElse(""));
        }
        return result;
    }

    private Map<String, Boolean> featureEnabledFlags() {
        Map<String, Boolean> result = new LinkedHashMap<>();
        for (LedgerAiFeature feature : CONNECTABLE_FEATURES) {
            result.put(feature.settingKey(), aiProperties.featureSettings(feature).isEnabled());
        }
        return result;
    }

    private boolean routingConfigured() {
        return readSetting(AI_ROUTING_CONFIGURED).map(Boolean::parseBoolean).orElse(false);
    }

    private String serializeRoutingCandidate(AdminAiServerCandidateRequest candidate) {
        try {
            return objectMapper.writeValueAsString(candidate);
        } catch (Exception exception) {
            throw new IllegalStateException("Unable to save AI routing candidate.", exception);
        }
    }

    private Optional<AdminAiServerCandidateRequest> deserializeRoutingCandidate(String value) {
        try {
            AdminAiServerCandidateRequest candidate = objectMapper.readValue(value, AdminAiServerCandidateRequest.class);
            return Optional.of(normalizeRoutingCandidate(candidate));
        } catch (Exception exception) {
            return Optional.empty();
        }
    }

    private Optional<String> readSetting(String settingKey) {
        try {
            String value = jdbcTemplate.query(
                    "select setting_value from " + SETTINGS_TABLE + " where setting_key = ?",
                    resultSet -> resultSet.next() ? resultSet.getString(1) : null,
                    settingKey
            );
            return Optional.ofNullable(value);
        } catch (RuntimeException exception) {
            return Optional.empty();
        }
    }

    private String routingCandidateSettingKey(int index) {
        return AI_ROUTING_CANDIDATE_PREFIX + index;
    }

    private String routingConnectionSettingKey(LedgerAiFeature feature) {
        return AI_ROUTING_CONNECTION_PREFIX + feature.settingKey();
    }

    private String requireText(String raw, String label, int maximumLength) {
        if (!hasText(raw)) {
            throw new BadRequestException(label + " is required.");
        }
        String value = raw.trim();
        if (value.length() > maximumLength) {
            throw new BadRequestException(label + " is too long.");
        }
        return value;
    }
    private String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder(digest.length * 2);
            for (byte item : digest) {
                result.append(String.format("%02x", item));
            }
            return result.toString();
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable.", exception);
        }
    }
    private AdminAiControlResponse aiControl() {
        return new AdminAiControlResponse(
                aiProperties.isEnabled(),
                aiProperties.getProvider(),
                aiProperties.getModel(),
                aiProperties.getWorkflowUrl(),
                aiProperties.getApiKeyHeader(),
                aiProperties.isApiKeyConfigured(),
                aiProperties.getLmStudioBaseUrl(),
                aiProperties.normalizedLmStudioChatPath(),
                aiProperties.normalizedLmStudioModelsPath(),
                hasText(aiProperties.getLmStudioApiKey()),
                aiProperties.getOpenAiBaseUrl(),
                aiProperties.normalizedOpenAiChatPath(),
                aiProperties.normalizedOpenAiModelsPath(),
                hasText(aiProperties.getOpenAiApiKey()),
                aiProperties.getTemperature(),
                aiProperties.getMaxTokens(),
                Math.max(0L, aiProperties.getConnectTimeout().toSeconds()),
                Math.max(0L, aiProperties.getReadTimeout().toSeconds()),
                aiProperties.isEnforceProviderUrlAllowlist(),
                aiProperties.getAllowedProviderHosts(),
                aiProperties.isConfigured(),
                aiProperties.statusMessage(),
                featureAiControl(LedgerAiFeature.LEDGER_ANALYSIS),
                featureAiControl(LedgerAiFeature.IMAGE_ANALYSIS),
                featureAiControl(LedgerAiFeature.EXCEL_IMPORT),
                routingCandidateResponses(),
                allRoutingConnections(),
                routingConfigured(),
                featureAiControl(LedgerAiFeature.DIARY_ASSIST),
                featureModelOverrides(),
                featureEnabledFlags(),
                featureAiControl(LedgerAiFeature.DIARY_ASSIST_INTENSE)
        );
    }

    private AdminAiFeatureConfigResponse featureAiControl(LedgerAiFeature feature) {
        LedgerAiFeatureConfig config = aiProperties.featureConfig(feature);
        boolean configured = aiProperties.isFeatureConfigured(feature);
        String message = aiProperties.featureStatusMessage(feature);
        return new AdminAiFeatureConfigResponse(
                feature.settingKey(),
                config.provider().name().toLowerCase(java.util.Locale.ROOT),
                config.model(),
                config.baseUrl(),
                config.chatPath(),
                config.modelsPath(),
                hasText(config.apiKey()),
                config.temperature(),
                config.maxTokens(),
                aiProperties.featureSettings(feature).isEnabled(),
                configured,
                message
        );
    }

    private String featureLabel(LedgerAiFeature feature) {
        return switch (feature) {
            case LEDGER_ANALYSIS -> "Ledger AI analysis";
            case IMAGE_ANALYSIS -> "Image analysis";
            case EXCEL_IMPORT -> "Excel AI import";
            case DIARY_ASSIST -> "Diary assist";
            case DIARY_ASSIST_INTENSE -> "Diary assist (intense)";
        };
    }
    private AdminAiServerStatusResponse probeAiServer(LedgerAiFeature feature, Map<String, ProbeResult> probed) {
        long started = System.nanoTime();
        LedgerAiFeatureConfig config = aiProperties.featureConfig(feature);
        String provider = config.provider().name().toLowerCase(java.util.Locale.ROOT);
        String featureLabel = featureLabel(feature);
        if (!aiProperties.isEnabled()) {
            return new AdminAiServerStatusResponse(false, provider, config.baseUrl(), config.modelsPath(), 0L, List.of(), featureLabel + " is disabled.");
        }
        if (!aiProperties.isFeatureConfigured(feature)) {
            String message = config.provider() == LedgerAiProvider.OPENAI && !hasText(config.apiKey())
                    ? "OpenAI API key is not configured."
                    : featureLabel + " server settings are incomplete or blocked by the provider host allowlist.";
            return new AdminAiServerStatusResponse(false, provider, config.baseUrl(), config.modelsPath(), 0L, List.of(), message);
        }

        String probeKey = provider + "|" + config.baseUrl() + "|" + config.modelsPath() + "|" + sha256(config.apiKey() == null ? "" : config.apiKey());
        ProbeResult previous = probed.get(probeKey);
        if (previous != null) {
            AdminAiServerStatusResponse shared = previous.response();
            return new AdminAiServerStatusResponse(shared.reachable(), shared.provider(), shared.baseUrl(), shared.modelsPath(),
                    shared.latencyMillis(), shared.models(),
                    shared.message() == null ? null : shared.message().replace(previous.featureLabel(), featureLabel));
        }

        AdminAiServerStatusResponse result;
        try {
            SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
            requestFactory.setConnectTimeout(aiProperties.getConnectTimeout());
            requestFactory.setReadTimeout(Duration.ofSeconds(Math.min(Math.max(aiProperties.getReadTimeout().toSeconds(), 3L), 15L)));
            RestClient client = RestClient.builder()
                    .baseUrl(config.baseUrl())
                    .requestFactory(requestFactory)
                    .build();
            RestClient.RequestHeadersSpec<?> request = client.get()
                    .uri(config.modelsPath())
                    .accept(MediaType.APPLICATION_JSON);
            if (hasText(config.apiKey())) {
                request = request.header("Authorization", "Bearer " + config.apiKey());
            }
            String body = request.retrieve().body(String.class);
            List<String> models = extractModels(body, 12);
            long elapsedMillis = (System.nanoTime() - started) / 1_000_000L;
            result = new AdminAiServerStatusResponse(true, provider, config.baseUrl(), config.modelsPath(), elapsedMillis, models,
                    models.isEmpty() ? featureLabel + " server responded, but model list is empty." : featureLabel + " server responded normally.");
        } catch (RuntimeException exception) {
            long elapsedMillis = (System.nanoTime() - started) / 1_000_000L;
            result = new AdminAiServerStatusResponse(false, provider, config.baseUrl(), config.modelsPath(), elapsedMillis, List.of(), safeMessage(exception));
        }
        probed.put(probeKey, new ProbeResult(featureLabel, result));
        return result;
    }
    private AdminAiServerStatusResponse probeN8nStatus(long started) {
        long elapsedMillis = (System.nanoTime() - started) / 1_000_000L;
        if (!hasText(aiProperties.getWorkflowUrl())) {
            return new AdminAiServerStatusResponse(false, aiProperties.getProvider(), aiProperties.getWorkflowUrl(), "webhook", elapsedMillis, List.of(), "n8n workflow URL is not configured.");
        }
        if (!aiProperties.isWorkflowConfigured()) {
            return new AdminAiServerStatusResponse(false, aiProperties.getProvider(), aiProperties.getWorkflowUrl(), "webhook", elapsedMillis, List.of(), aiProperties.statusMessage());
        }
        if (!aiProperties.isApiKeyConfigured()) {
            return new AdminAiServerStatusResponse(false, aiProperties.getProvider(), aiProperties.getWorkflowUrl(), "webhook", elapsedMillis, List.of(), "n8n API key is not configured.");
        }
        return new AdminAiServerStatusResponse(true, aiProperties.getProvider(), aiProperties.getWorkflowUrl(), "webhook", elapsedMillis, List.of(), "n8n workflow is configured. Live probe is skipped to avoid triggering analysis.");
    }

    private AdminDataServerStatusResponse probeDataServer() {
        boolean reachable = false;
        String product = "-";
        String message = "Database connection was not checked.";
        try {
            Integer one = jdbcTemplate.queryForObject("select 1", Integer.class);
            reachable = one != null && one == 1;
            product = jdbcTemplate.execute((org.springframework.jdbc.core.ConnectionCallback<String>) connection -> connection.getMetaData().getDatabaseProductName());
            message = reachable ? "Database connection is healthy." : "Database response was invalid.";
        } catch (Exception exception) {
            message = safeMessage(exception);
        }
        AdminMinioStorageSummaryResponse storage = minioBackupArchiveService.getSummary();
        return new AdminDataServerStatusResponse(reachable, product, databaseHost(), message, storage);
    }

    private String databaseHost() {
        try {
            String url = jdbcTemplate.execute((org.springframework.jdbc.core.ConnectionCallback<String>) connection -> connection.getMetaData().getURL());
            if (!hasText(url)) {
                return "-";
            }
            int marker = url.indexOf("://");
            if (marker < 0) {
                return "-";
            }
            String rest = url.substring(marker + 3);
            int slash = rest.indexOf('/');
            return slash >= 0 ? rest.substring(0, slash) : rest;
        } catch (Exception exception) {
            return "-";
        }
    }

    private List<String> extractModels(String body, int limit) {
        if (!hasText(body)) {
            return List.of();
        }
        try {
            JsonNode root = objectMapper.readTree(body);
            List<String> models = new ArrayList<>();
            collectModels(root.path("data"), models);
            collectModels(root.path("models"), models);
            collectModels(root, models);
            return models.stream().distinct().limit(limit).toList();
        } catch (Exception exception) {
            return List.of();
        }
    }

    private void collectModels(JsonNode node, List<String> models) {
        if (node == null || node.isMissingNode() || node.isNull()) {
            return;
        }
        if (node.isArray()) {
            for (JsonNode item : node) {
                addModel(item, models);
            }
            return;
        }
        addModel(node, models);
    }

    private void addModel(JsonNode node, List<String> models) {
        if (node == null || node.isMissingNode() || node.isNull()) {
            return;
        }
        if (node.isTextual() && hasText(node.asText())) {
            models.add(node.asText());
            return;
        }
        for (String field : List.of("id", "model", "key", "name", "path")) {
            String value = node.path(field).asText("");
            if (hasText(value)) {
                models.add(value);
                return;
            }
        }
    }

    private void applyPersistedSettings() {
        Map<String, String> settings = jdbcTemplate.query("select setting_key, setting_value from " + SETTINGS_TABLE, resultSet -> {
            Map<String, String> result = new LinkedHashMap<>();
            while (resultSet.next()) {
                result.put(resultSet.getString("setting_key"), resultSet.getString("setting_value"));
            }
            return result;
        });
        applyBoolean(settings, "ai.enabled", aiProperties::setEnabled);
        applyText(settings, "ai.provider", value -> aiProperties.setProvider(normalizeProvider(value)));
        applyText(settings, "ai.model", aiProperties::setModel);
        applyText(settings, "ai.workflow-url", aiProperties::setWorkflowUrl);
        applyText(settings, "ai.api-key-header", aiProperties::setApiKeyHeader);
        applyText(settings, "ai.lmstudio-base-url", aiProperties::setLmStudioBaseUrl);
        applyText(settings, "ai.lmstudio-chat-path", aiProperties::setLmStudioChatPath);
        applyText(settings, "ai.lmstudio-models-path", aiProperties::setLmStudioModelsPath);
        applyText(settings, "ai.openai-base-url", aiProperties::setOpenAiBaseUrl);
        applyText(settings, "ai.openai-chat-path", aiProperties::setOpenAiChatPath);
        applyText(settings, "ai.openai-models-path", aiProperties::setOpenAiModelsPath);
        applyDouble(settings, "ai.temperature", aiProperties::setTemperature);
        applyInteger(settings, "ai.max-tokens", aiProperties::setMaxTokens);
        applyDurationSeconds(settings, "ai.connect-timeout-seconds", aiProperties::setConnectTimeout);
        applyDurationSeconds(settings, "ai.read-timeout-seconds", aiProperties::setReadTimeout);
        applyBoolean(settings, "ai.enforce-provider-url-allowlist", aiProperties::setEnforceProviderUrlAllowlist);
        applyText(settings, "ai.allowed-provider-hosts", aiProperties::setAllowedProviderHosts);
        restoreEncryptedSetting(settings, AI_API_KEY_ENCRYPTED, aiProperties::setApiKey);
        restoreEncryptedSetting(settings, AI_LMSTUDIO_API_KEY_ENCRYPTED, aiProperties::setLmStudioApiKey);
        restoreEncryptedSetting(settings, AI_OPENAI_API_KEY_ENCRYPTED, aiProperties::setOpenAiApiKey);
        restoreFeatureSettings(settings, LedgerAiFeature.LEDGER_ANALYSIS, aiProperties.getLedger());
        restoreFeatureSettings(settings, LedgerAiFeature.IMAGE_ANALYSIS, aiProperties.getImage());
        restoreFeatureSettings(settings, LedgerAiFeature.EXCEL_IMPORT, aiProperties.getExcel());
        restoreFeatureSettings(settings, LedgerAiFeature.DIARY_ASSIST, aiProperties.getDiary());
        restoreFeatureSettings(settings, LedgerAiFeature.DIARY_ASSIST_INTENSE, aiProperties.getDiaryIntense());
        applyLong(settings, "minio.storage-capacity-bytes", minioProperties::setStorageCapacityBytes);
    }

    private void restoreFeatureSettings(Map<String, String> settings, LedgerAiFeature feature, LedgerAiFeatureSettings target) {
        String prefix = featureSettingPrefix(feature);
        applyText(settings, prefix + "provider", target::setProvider);
        applyText(settings, prefix + "model", target::setModel);
        applyText(settings, prefix + "base-url", target::setBaseUrl);
        applyText(settings, prefix + "chat-path", target::setChatPath);
        applyText(settings, prefix + "models-path", target::setModelsPath);
        applyDouble(settings, prefix + "temperature", target::setTemperature);
        applyInteger(settings, prefix + "max-tokens", target::setMaxTokens);
        applyBoolean(settings, prefix + "enabled", target::setEnabled);
        restoreEncryptedSetting(settings, prefix + "api-key.encrypted", target::setApiKey);
    }

    private void persistFeatureSettings(LedgerAiFeature feature, LedgerAiFeatureSettings source) {
        String prefix = featureSettingPrefix(feature);
        persistSetting(prefix + "provider", source.getProvider());
        persistSetting(prefix + "model", source.getModel());
        persistSetting(prefix + "base-url", source.getBaseUrl());
        persistSetting(prefix + "chat-path", source.getChatPath());
        persistSetting(prefix + "models-path", source.getModelsPath());
        persistSetting(prefix + "temperature", source.getTemperature() == null ? "" : Double.toString(source.getTemperature()));
        persistSetting(prefix + "max-tokens", source.getMaxTokens() == null ? "" : Integer.toString(source.getMaxTokens()));
        persistSetting(prefix + "enabled", Boolean.toString(source.isEnabled()));
        persistEncryptedSetting(prefix + "api-key.encrypted", source.getApiKey());
    }

    private String featureSettingPrefix(LedgerAiFeature feature) {
        return "ai.feature." + feature.settingKey() + ".";
    }
    private void persistRuntimeSettings() {
        persistRuntimeSettings(null);
    }

    private void persistRuntimeSettings(String presetKey) {
        try {
            persistSetting("ai.enabled", Boolean.toString(aiProperties.isEnabled()));
            persistSetting("ai.provider", aiProperties.getProvider());
            persistSetting("ai.model", aiProperties.getModel());
            persistSetting("ai.workflow-url", aiProperties.getWorkflowUrl());
            persistSetting("ai.api-key-header", aiProperties.getApiKeyHeader());
            persistSetting("ai.lmstudio-base-url", aiProperties.getLmStudioBaseUrl());
            persistSetting("ai.lmstudio-chat-path", aiProperties.getLmStudioChatPath());
            persistSetting("ai.lmstudio-models-path", aiProperties.getLmStudioModelsPath());
            persistSetting("ai.openai-base-url", aiProperties.getOpenAiBaseUrl());
            persistSetting("ai.openai-chat-path", aiProperties.getOpenAiChatPath());
            persistSetting("ai.openai-models-path", aiProperties.getOpenAiModelsPath());
            persistSetting("ai.temperature", Double.toString(aiProperties.getTemperature()));
            persistSetting("ai.max-tokens", Integer.toString(aiProperties.getMaxTokens()));
            persistSetting("ai.connect-timeout-seconds", Long.toString(aiProperties.getConnectTimeout().toSeconds()));
            persistSetting("ai.read-timeout-seconds", Long.toString(aiProperties.getReadTimeout().toSeconds()));
            persistSetting("ai.enforce-provider-url-allowlist", Boolean.toString(aiProperties.isEnforceProviderUrlAllowlist()));
            persistSetting("ai.allowed-provider-hosts", aiProperties.getAllowedProviderHosts());
            persistEncryptedSetting(AI_API_KEY_ENCRYPTED, aiProperties.getApiKey());
            persistEncryptedSetting(AI_LMSTUDIO_API_KEY_ENCRYPTED, aiProperties.getLmStudioApiKey());
            persistEncryptedSetting(AI_OPENAI_API_KEY_ENCRYPTED, aiProperties.getOpenAiApiKey());
            persistFeatureSettings(LedgerAiFeature.LEDGER_ANALYSIS, aiProperties.getLedger());
            persistFeatureSettings(LedgerAiFeature.IMAGE_ANALYSIS, aiProperties.getImage());
            persistFeatureSettings(LedgerAiFeature.EXCEL_IMPORT, aiProperties.getExcel());
            persistFeatureSettings(LedgerAiFeature.DIARY_ASSIST, aiProperties.getDiary());
            persistFeatureSettings(LedgerAiFeature.DIARY_ASSIST_INTENSE, aiProperties.getDiaryIntense());
            persistPresetSecrets(presetKey);
            persistSetting("minio.storage-capacity-bytes", Long.toString(minioProperties.getStorageCapacityBytes()));
            persistenceMessage = "설정이 저장되었습니다.";
        } catch (RuntimeException exception) {
            persistenceMessage = "설정 저장소에 저장하지 못했습니다. 변경값은 현재 실행 중인 서버에만 반영되었습니다.";
        }
    }

    private void persistSetting(String key, String value) {
        String safeValue = value == null ? "" : value;
        int updated = jdbcTemplate.update("update " + SETTINGS_TABLE + " set setting_value = ?, updated_at = current_timestamp where setting_key = ?", safeValue, key);
        if (updated == 0) {
            try {
                jdbcTemplate.update("insert into " + SETTINGS_TABLE + " (setting_key, setting_value, updated_at) values (?, ?, current_timestamp)", key, safeValue);
            } catch (RuntimeException exception) {
                jdbcTemplate.update("update " + SETTINGS_TABLE + " set setting_value = ?, updated_at = current_timestamp where setting_key = ?", safeValue, key);
            }
        }
    }

    private void applyText(Map<String, String> settings, String key, java.util.function.Consumer<String> setter) {
        if (settings.containsKey(key)) {
            try {
                setter.accept(settings.get(key));
            } catch (RuntimeException exception) {
                // Ignore invalid persisted setting.
            }
        }
    }

    private void applyBoolean(Map<String, String> settings, String key, java.util.function.Consumer<Boolean> setter) {
        if (settings.containsKey(key)) {
            setter.accept(Boolean.parseBoolean(settings.get(key)));
        }
    }

    private void applyInteger(Map<String, String> settings, String key, java.util.function.IntConsumer setter) {
        if (settings.containsKey(key)) {
            try {
                setter.accept(Integer.parseInt(settings.get(key)));
            } catch (NumberFormatException exception) {
                // Ignore invalid persisted setting.
            }
        }
    }

    private void applyLong(Map<String, String> settings, String key, java.util.function.LongConsumer setter) {
        if (settings.containsKey(key)) {
            try {
                setter.accept(Long.parseLong(settings.get(key)));
            } catch (NumberFormatException exception) {
                // Ignore invalid persisted setting.
            }
        }
    }

    private void applyDouble(Map<String, String> settings, String key, java.util.function.DoubleConsumer setter) {
        if (settings.containsKey(key)) {
            try {
                setter.accept(Double.parseDouble(settings.get(key)));
            } catch (NumberFormatException exception) {
                // Ignore invalid persisted setting.
            }
        }
    }

    private void applyDurationSeconds(Map<String, String> settings, String key, java.util.function.Consumer<Duration> setter) {
        if (settings.containsKey(key)) {
            try {
                long seconds = Long.parseLong(settings.get(key));
                if (seconds > 0L) {
                    setter.accept(Duration.ofSeconds(seconds));
                }
            } catch (NumberFormatException exception) {
                // Ignore invalid persisted setting.
            }
        }
    }

    private String requireHttpUrl(String raw, String label) {
        String value = raw == null ? "" : raw.trim();
        if (!hasText(value)) {
            return "";
        }
        try {
            URI uri = URI.create(value);
            String scheme = uri.getScheme();
            if (("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) && hasText(uri.getHost())) {
                return value;
            }
        } catch (IllegalArgumentException exception) {
            // handled below
        }
        throw new BadRequestException(label + " must be a valid http(s) URL.");
    }

    private String normalizePath(String raw, String label) {
        String value = raw == null ? "" : raw.trim();
        if (!value.startsWith("/")) {
            throw new BadRequestException(label + " must start with /.");
        }
        return value;
    }

    private Duration seconds(long value, String label) {
        if (value < 1L || value > 600L) {
            throw new BadRequestException(label + " must be between 1 and 600 seconds.");
        }
        return Duration.ofSeconds(value);
    }

    private String safeMessage(Exception exception) {
        String message = exception == null ? null : exception.getMessage();
        if (!hasText(message)) {
            return "Status check failed.";
        }
        return message.length() > 240 ? message.substring(0, 240) : message;
    }

    private String normalizeProvider(String value) {
        String provider = value == null ? "" : value.trim().toLowerCase(java.util.Locale.ROOT);
        return switch (provider) {
            case "lmstudio", "lm-studio", "lm_studio", "openai-compatible" -> "lmstudio";
            case "openai", "openai-api", "chatgpt" -> "openai";
            case "ollama" -> "ollama";
            case "n8n" -> "n8n";
            default -> throw new BadRequestException("AI provider must be lmstudio, openai, ollama, or n8n.");
        };
    }
    private String defaultText(String value, String fallback) {
        return hasText(value) ? value.trim() : fallback;
    }

    private boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
