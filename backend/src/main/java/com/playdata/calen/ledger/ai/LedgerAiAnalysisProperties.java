package com.playdata.calen.ledger.ai;

import java.net.URI;
import java.net.URISyntaxException;
import java.time.Duration;
import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Component
@ConfigurationProperties(prefix = "app.ledger.ai")
public class LedgerAiAnalysisProperties {

    private boolean enabled = true;
    private String provider = "lmstudio";
    private String workflowUrl = "";
    private String apiKey = "";
    private String apiKeyHeader = "X-TravelLedger-AI-Key";
    private String model = "auto";
    private String lmStudioBaseUrl = "http://localhost:1234";
    private String lmStudioModelsPath = "/v1/models";
    private String lmStudioChatPath = "/v1/chat/completions";
    private String lmStudioApiKey = "";
    private String openAiBaseUrl = "https://api.openai.com";
    private String openAiModelsPath = "/v1/models";
    private String openAiChatPath = "/v1/chat/completions";
    private String openAiApiKey = "";
    private double temperature = 0.2;
    private int maxTokens = 4096;
    private boolean imageSseEnabled = false;
    private Duration connectTimeout = Duration.ofSeconds(3);
    private Duration readTimeout = Duration.ofMinutes(10);
    private boolean enforceProviderUrlAllowlist = true;
    private String allowedProviderHosts = "localhost,127.0.0.1,::1,api.openai.com";
    private LedgerAiFeatureSettings ledger = new LedgerAiFeatureSettings();
    private LedgerAiFeatureSettings image = new LedgerAiFeatureSettings();
    private LedgerAiFeatureSettings excel = new LedgerAiFeatureSettings();
    private LedgerAiFeatureSettings diary = LedgerAiFeatureSettings.disabledByDefault();
    private LedgerAiFeatureSettings diaryIntense = LedgerAiFeatureSettings.disabledByDefault();

    public boolean isEnabled() {
        return enabled;
    }

    public boolean isImageSseEnabled() {
        return imageSseEnabled;
    }

    public void setImageSseEnabled(boolean imageSseEnabled) {
        this.imageSseEnabled = imageSseEnabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public String getProvider() {
        return provider;
    }

    public void setProvider(String provider) {
        this.provider = provider;
    }

    public LedgerAiProvider provider() {
        return LedgerAiProvider.from(provider);
    }

    public String getWorkflowUrl() {
        return workflowUrl;
    }

    public void setWorkflowUrl(String workflowUrl) {
        this.workflowUrl = workflowUrl;
    }

    public String getApiKey() {
        return apiKey;
    }

    public void setApiKey(String apiKey) {
        this.apiKey = apiKey;
    }

    public String getApiKeyHeader() {
        return apiKeyHeader;
    }

    public void setApiKeyHeader(String apiKeyHeader) {
        this.apiKeyHeader = apiKeyHeader;
    }

    public String getModel() {
        return model;
    }

    public void setModel(String model) {
        this.model = model;
    }

    public String getLmStudioBaseUrl() {
        return lmStudioBaseUrl;
    }

    public void setLmStudioBaseUrl(String lmStudioBaseUrl) {
        this.lmStudioBaseUrl = lmStudioBaseUrl;
    }

    public String getLmStudioModelsPath() {
        return lmStudioModelsPath;
    }

    public void setLmStudioModelsPath(String lmStudioModelsPath) {
        this.lmStudioModelsPath = lmStudioModelsPath;
    }

    public String normalizedLmStudioModelsPath() {
        if (lmStudioModelsPath == null || lmStudioModelsPath.isBlank()) {
            return "/v1/models";
        }
        return normalizeRelativeEndpointPath(lmStudioModelsPath, "/v1/models");
    }

    public String getLmStudioChatPath() {
        return lmStudioChatPath;
    }

    public void setLmStudioChatPath(String lmStudioChatPath) {
        this.lmStudioChatPath = lmStudioChatPath;
    }

    public String normalizedLmStudioChatPath() {
        if (lmStudioChatPath == null || lmStudioChatPath.isBlank()) {
            return "/v1/chat/completions";
        }
        return normalizeRelativeEndpointPath(lmStudioChatPath, "/v1/chat/completions");
    }

    public String getLmStudioApiKey() {
        return lmStudioApiKey;
    }

    public void setLmStudioApiKey(String lmStudioApiKey) {
        this.lmStudioApiKey = lmStudioApiKey;
    }

    public String getOpenAiBaseUrl() {
        return openAiBaseUrl;
    }

    public void setOpenAiBaseUrl(String openAiBaseUrl) {
        this.openAiBaseUrl = openAiBaseUrl;
    }

    public String getOpenAiModelsPath() {
        return openAiModelsPath;
    }

    public void setOpenAiModelsPath(String openAiModelsPath) {
        this.openAiModelsPath = openAiModelsPath;
    }

    public String normalizedOpenAiModelsPath() {
        if (openAiModelsPath == null || openAiModelsPath.isBlank()) {
            return "/v1/models";
        }
        return normalizeRelativeEndpointPath(openAiModelsPath, "/v1/models");
    }

    public String getOpenAiChatPath() {
        return openAiChatPath;
    }

    public void setOpenAiChatPath(String openAiChatPath) {
        this.openAiChatPath = openAiChatPath;
    }

    public String normalizedOpenAiChatPath() {
        if (openAiChatPath == null || openAiChatPath.isBlank()) {
            return "/v1/chat/completions";
        }
        return normalizeRelativeEndpointPath(openAiChatPath, "/v1/chat/completions");
    }

    public String getOpenAiApiKey() {
        return openAiApiKey;
    }

    public void setOpenAiApiKey(String openAiApiKey) {
        this.openAiApiKey = openAiApiKey;
    }

    public double getTemperature() {
        return temperature;
    }

    public void setTemperature(double temperature) {
        this.temperature = temperature;
    }

    public int getMaxTokens() {
        return maxTokens;
    }

    public void setMaxTokens(int maxTokens) {
        this.maxTokens = maxTokens;
    }

    public Duration getConnectTimeout() {
        return connectTimeout;
    }

    public void setConnectTimeout(Duration connectTimeout) {
        this.connectTimeout = connectTimeout;
    }

    public Duration getReadTimeout() {
        return readTimeout;
    }

    public void setReadTimeout(Duration readTimeout) {
        this.readTimeout = readTimeout;
    }

    public boolean isEnforceProviderUrlAllowlist() {
        return enforceProviderUrlAllowlist;
    }

    public void setEnforceProviderUrlAllowlist(boolean enforceProviderUrlAllowlist) {
        this.enforceProviderUrlAllowlist = enforceProviderUrlAllowlist;
    }

    public String getAllowedProviderHosts() {
        return allowedProviderHosts;
    }

    public void setAllowedProviderHosts(String allowedProviderHosts) {
        this.allowedProviderHosts = allowedProviderHosts;
    }

    public LedgerAiFeatureSettings getLedger() {
        return ledger;
    }

    public void setLedger(LedgerAiFeatureSettings ledger) {
        this.ledger = ledger == null ? new LedgerAiFeatureSettings() : ledger;
    }

    public LedgerAiFeatureSettings getImage() {
        return image;
    }

    public void setImage(LedgerAiFeatureSettings image) {
        this.image = image == null ? new LedgerAiFeatureSettings() : image;
    }

    public LedgerAiFeatureSettings getExcel() {
        return excel;
    }

    public void setExcel(LedgerAiFeatureSettings excel) {
        this.excel = excel == null ? new LedgerAiFeatureSettings() : excel;
    }

    public LedgerAiFeatureSettings getDiary() {
        return diary;
    }

    public void setDiary(LedgerAiFeatureSettings diary) {
        this.diary = diary == null ? LedgerAiFeatureSettings.disabledByDefault() : diary;
    }

    public LedgerAiFeatureSettings getDiaryIntense() {
        return diaryIntense;
    }

    public void setDiaryIntense(LedgerAiFeatureSettings diaryIntense) {
        this.diaryIntense = diaryIntense == null ? LedgerAiFeatureSettings.disabledByDefault() : diaryIntense;
    }

    /**
     * Feature profiles fall back to the legacy global properties so existing
     * deployments keep working until an administrator saves a feature profile.
     */
    public LedgerAiFeatureSettings featureSettings(LedgerAiFeature feature) {
        return switch (feature) {
            case LEDGER_ANALYSIS -> ledger;
            case IMAGE_ANALYSIS -> image;
            case EXCEL_IMPORT -> excel;
            case DIARY_ASSIST -> diary;
            case DIARY_ASSIST_INTENSE -> diaryIntense;
        };
    }

    public LedgerAiFeatureConfig featureConfig(LedgerAiFeature feature) {
        LedgerAiFeatureSettings settings = featureSettings(feature);
        LedgerAiProvider selectedProvider = hasText(settings.getProvider()) ? LedgerAiProvider.from(settings.getProvider()) : provider();
        String baseUrl = firstNonBlank(settings.getBaseUrl(), legacyBaseUrl(selectedProvider));
        String chatPath = normalizeRelativeEndpointPath(firstNonBlank(settings.getChatPath(), defaultChatPath(selectedProvider)), defaultChatPath(selectedProvider));
        String modelsPath = normalizeRelativeEndpointPath(firstNonBlank(settings.getModelsPath(), defaultModelsPath(selectedProvider)), defaultModelsPath(selectedProvider));
        String selectedModel = firstNonBlank(settings.getModel(), legacyModel(selectedProvider));
        String selectedApiKey = firstNonBlank(settings.getApiKey(), legacyApiKey(selectedProvider));
        double selectedTemperature = settings.getTemperature() == null ? temperature : settings.getTemperature();
        int selectedMaxTokens = settings.getMaxTokens() == null ? maxTokens : settings.getMaxTokens();
        return new LedgerAiFeatureConfig(selectedProvider, selectedModel, baseUrl, chatPath, modelsPath,
                selectedApiKey, selectedTemperature, selectedMaxTokens);
    }

    public boolean isFeatureConfigured(LedgerAiFeature feature) {
        if (!enabled || !featureSettings(feature).isEnabled()) {
            return false;
        }
        LedgerAiFeatureConfig config = featureConfig(feature);
        if (config.provider() == LedgerAiProvider.N8N) {
            return false;
        }
        if (!hasText(config.baseUrl()) || !isProviderUrlAllowed(config.baseUrl())
                || !isSafeRelativeEndpointPath(config.chatPath()) || !isSafeRelativeEndpointPath(config.modelsPath())) {
            return false;
        }
        if (config.provider() == LedgerAiProvider.OPENAI) {
            return hasText(config.apiKey()) && hasText(config.model()) && !"auto".equalsIgnoreCase(config.model().trim());
        }
        return true;
    }

    public String featureStatusMessage(LedgerAiFeature feature) {
        String label = switch (feature) {
            case LEDGER_ANALYSIS -> "가계부 AI 분석";
            case IMAGE_ANALYSIS -> "영수증 사진 분석";
            case EXCEL_IMPORT -> "AI 엑셀 가져오기";
            case DIARY_ASSIST -> "일기 도움";
            case DIARY_ASSIST_INTENSE -> "일기 도움(진하게 전용)";
        };
        if (!enabled) {
            return label + " 기능이 꺼져 있습니다.";
        }
        if (!featureSettings(feature).isEnabled()) {
            return label + " 기능이 AI 서버에 연결되어 있지 않습니다.";
        }
        LedgerAiFeatureConfig config = featureConfig(feature);
        if (!hasText(config.baseUrl()) || !isProviderUrlAllowed(config.baseUrl())) {
            return label + "의 서버 주소는 HTTP(S) 주소이고 허용된 호스트여야 합니다.";
        }
        if (!isSafeRelativeEndpointPath(config.chatPath()) || !isSafeRelativeEndpointPath(config.modelsPath())) {
            return label + "의 대화 경로와 모델 목록 경로는 서버 안의 상대 경로여야 합니다.";
        }
        if (config.provider() == LedgerAiProvider.OPENAI) {
            if (!hasText(config.apiKey())) {
                return label + "에 쓸 OpenAI API 키가 없습니다.";
            }
            if (!hasText(config.model()) || "auto".equalsIgnoreCase(config.model().trim())) {
                return label + "에 쓸 OpenAI 모델을 정해야 합니다.";
            }
        }
        if (config.provider() == LedgerAiProvider.N8N) {
            return label + "에는 n8n을 쓸 수 없습니다. OpenAI API, LM Studio, Ollama 중에서 골라 주세요.";
        }
        return label + " 서버 설정이 준비되었습니다.";
    }

    private String legacyBaseUrl(LedgerAiProvider selectedProvider) {
        return switch (selectedProvider) {
            case OPENAI -> openAiBaseUrl;
            case OLLAMA -> "http://localhost:11434";
            case LMSTUDIO -> lmStudioBaseUrl;
            case N8N -> workflowUrl;
        };
    }

    private String legacyModel(LedgerAiProvider selectedProvider) {
        return selectedProvider == LedgerAiProvider.N8N ? "" : model;
    }

    private String legacyApiKey(LedgerAiProvider selectedProvider) {
        return switch (selectedProvider) {
            case OPENAI -> openAiApiKey;
            case LMSTUDIO -> lmStudioApiKey;
            default -> "";
        };
    }

    private String defaultChatPath(LedgerAiProvider selectedProvider) {
        return selectedProvider == LedgerAiProvider.OLLAMA ? "/api/chat" : "/v1/chat/completions";
    }

    private String defaultModelsPath(LedgerAiProvider selectedProvider) {
        return selectedProvider == LedgerAiProvider.OLLAMA ? "/api/tags" : "/v1/models";
    }

    private String firstNonBlank(String primary, String fallback) {
        return hasText(primary) ? primary.trim() : fallback;
    }
    public boolean isWorkflowConfigured() {
        return hasText(workflowUrl) && isProviderUrlAllowed(workflowUrl);
    }

    public boolean isApiKeyConfigured() {
        return apiKey != null && !apiKey.isBlank();
    }

    public boolean isLmStudioConfigured() {
        return hasText(lmStudioBaseUrl)
                && isProviderUrlAllowed(lmStudioBaseUrl)
                && hasSafeLmStudioEndpointPaths();
    }

    public boolean isOpenAiConfigured() {
        return hasText(openAiBaseUrl)
                && isProviderUrlAllowed(openAiBaseUrl)
                && hasSafeOpenAiEndpointPaths()
                && hasText(openAiApiKey)
                && !isOpenAiModelAuto();
    }

    public boolean isLmStudioModelAuto() {
        return !hasText(model) || "auto".equalsIgnoreCase(model.trim());
    }

    public boolean isOpenAiModelAuto() {
        return !hasText(model) || "auto".equalsIgnoreCase(model.trim());
    }

    public String normalizedLmStudioModel() {
        return isLmStudioModelAuto() ? "" : model.trim();
    }

    public String normalizedOpenAiModel() {
        return isOpenAiModelAuto() ? "" : model.trim();
    }

public String activeOpenAiCompatibleBaseUrl() {
        return switch (provider()) {
            case OPENAI -> openAiBaseUrl;
            case OLLAMA -> featureConfig(LedgerAiFeature.LEDGER_ANALYSIS).baseUrl();
            default -> lmStudioBaseUrl;
        };
    }

public String activeOpenAiCompatibleModelsPath() {
        return provider() == LedgerAiProvider.OLLAMA ? featureConfig(LedgerAiFeature.LEDGER_ANALYSIS).modelsPath()
                : provider() == LedgerAiProvider.OPENAI ? normalizedOpenAiModelsPath() : normalizedLmStudioModelsPath();
    }

public String activeOpenAiCompatibleChatPath() {
        return provider() == LedgerAiProvider.OLLAMA ? featureConfig(LedgerAiFeature.LEDGER_ANALYSIS).chatPath()
                : provider() == LedgerAiProvider.OPENAI ? normalizedOpenAiChatPath() : normalizedLmStudioChatPath();
    }

public String activeOpenAiCompatibleApiKey() {
        return provider() == LedgerAiProvider.OLLAMA ? featureConfig(LedgerAiFeature.LEDGER_ANALYSIS).apiKey()
                : provider() == LedgerAiProvider.OPENAI ? openAiApiKey : lmStudioApiKey;
    }

public String activeOpenAiCompatibleModel() {
        return provider() == LedgerAiProvider.OLLAMA ? featureConfig(LedgerAiFeature.LEDGER_ANALYSIS).model()
                : provider() == LedgerAiProvider.OPENAI ? normalizedOpenAiModel() : normalizedLmStudioModel();
    }

public String openAiCompatibleProviderLabel() {
        return switch (provider()) {
            case OPENAI -> "OpenAI API";
            case OLLAMA -> "Ollama";
            default -> "LM Studio";
        };
    }

    public boolean isConfigured() {
        if (!enabled) {
            return false;
        }
        return switch (provider()) {
            case LMSTUDIO -> isLmStudioConfigured();
            case OPENAI -> isOpenAiConfigured();
            case OLLAMA -> isFeatureConfigured(LedgerAiFeature.LEDGER_ANALYSIS);
            case N8N -> isWorkflowConfigured();
        };
    }

    public String statusMessage() {
        if (!enabled) {
            return "AI 분석이 꺼져 있습니다. 켜려면 APP_LEDGER_AI_ENABLED=true로 설정하세요.";
        }
        if (provider() == LedgerAiProvider.LMSTUDIO) {
            if (!hasText(lmStudioBaseUrl)) {
                return "LM Studio 주소가 없습니다. APP_LEDGER_AI_LMSTUDIO_BASE_URL을 설정하세요.";
            }
            if (!isProviderUrlAllowed(lmStudioBaseUrl)) {
                return "LM Studio 주소는 HTTP(S) 주소이고 허용 목록(APP_LEDGER_AI_ALLOWED_PROVIDER_HOSTS)에 있는 호스트여야 합니다.";
            }
            if (!hasSafeLmStudioEndpointPaths()) {
                return "LM Studio의 대화 경로와 모델 목록 경로는 서버 안의 상대 경로여야 합니다.";
            }
            if (isLmStudioModelAuto()) {
                return "LM Studio AI 분석이 준비되었습니다. 모델은 "
                        + normalizedLmStudioModelsPath() + "에서 고릅니다.";
            }
            return "LM Studio AI 분석이 준비되었습니다.";
        }
        if (provider() == LedgerAiProvider.OLLAMA) {
            LedgerAiFeatureConfig config = featureConfig(LedgerAiFeature.LEDGER_ANALYSIS);
            if (!hasText(config.baseUrl()) || !isProviderUrlAllowed(config.baseUrl())) {
                return "Ollama 주소는 HTTP(S) 주소이고 허용 목록(APP_LEDGER_AI_ALLOWED_PROVIDER_HOSTS)에 있는 호스트여야 합니다.";
            }
            if (!isSafeRelativeEndpointPath(config.chatPath()) || !isSafeRelativeEndpointPath(config.modelsPath())) {
                return "Ollama의 대화 경로와 모델 목록 경로는 서버 안의 상대 경로여야 합니다.";
            }
            return "Ollama AI 분석이 준비되었습니다.";
        }
        if (provider() == LedgerAiProvider.OPENAI) {
            if (!hasText(openAiBaseUrl)) {
                return "OpenAI API 주소가 없습니다. APP_LEDGER_AI_OPENAI_BASE_URL을 설정하세요.";
            }
            if (!isProviderUrlAllowed(openAiBaseUrl)) {
                return "OpenAI API 주소는 HTTP(S) 주소이고 허용 목록(APP_LEDGER_AI_ALLOWED_PROVIDER_HOSTS)에 있는 호스트여야 합니다.";
            }
            if (!hasSafeOpenAiEndpointPaths()) {
                return "OpenAI API의 대화 경로와 모델 목록 경로는 서버 안의 상대 경로여야 합니다.";
            }
            if (!hasText(openAiApiKey)) {
                return "OpenAI API 키가 없습니다. APP_LEDGER_AI_OPENAI_API_KEY를 설정하세요.";
            }
            if (isOpenAiModelAuto()) {
                return "OpenAI API 모델을 정해야 합니다. APP_LEDGER_AI_MODEL을 설정하세요.";
            }
            return "OpenAI API 분석이 준비되었습니다.";
        }
        if (!hasText(workflowUrl)) {
            return "n8n webhook 주소가 없습니다. APP_LEDGER_AI_WORKFLOW_URL을 설정하세요.";
        }
        if (!isProviderUrlAllowed(workflowUrl)) {
            return "n8n webhook 호스트가 허용 목록에 없습니다. APP_LEDGER_AI_ALLOWED_PROVIDER_HOSTS를 확인하세요.";
        }
        if (!isApiKeyConfigured()) {
            return "n8n webhook API 키가 없습니다. APP_LEDGER_AI_API_KEY를 설정하세요.";
        }
        return "n8n AI 분석이 준비되었습니다.";
    }
    public boolean isProviderUrlAllowed(String value) {
        if (parseProviderUri(value) == null) {
            return false;
        }
        if (!enforceProviderUrlAllowlist) {
            return true;
        }
        return isHostAllowed(value, allowedProviderHosts);
    }

    /** True when the URL is a valid http(s) provider URL whose host is in the comma-separated list. */
    public static boolean isHostAllowed(String url, String hostsCsv) {
        URI providerUri = parseProviderUri(url);
        if (providerUri == null) {
            return false;
        }
        String host = normalizeHost(providerUri.getHost());
        for (String allowedHost : safeText(hostsCsv).split(",")) {
            if (host.equals(normalizeHost(allowedHost))) {
                return true;
            }
        }
        return false;
    }

    public boolean hasSafeLmStudioEndpointPaths() {
        return isSafeRelativeEndpointPath(lmStudioChatPath)
                && isSafeRelativeEndpointPath(lmStudioModelsPath);
    }

    public boolean hasSafeOpenAiEndpointPaths() {
        return isSafeRelativeEndpointPath(openAiChatPath)
                && isSafeRelativeEndpointPath(openAiModelsPath);
    }

    private static URI parseProviderUri(String value) {
        if (!hasText(value)) {
            return null;
        }
        try {
            URI uri = new URI(value.trim());
            String scheme = safeText(uri.getScheme()).toLowerCase(Locale.ROOT);
            if (!("http".equals(scheme) || "https".equals(scheme))
                    || !hasText(uri.getHost())
                    || hasText(uri.getUserInfo())) {
                return null;
            }
            return uri;
        } catch (URISyntaxException exception) {
            return null;
        }
    }

    private String normalizeRelativeEndpointPath(String value, String fallback) {
        if (!isSafeRelativeEndpointPath(value)) {
            return fallback;
        }
        String path = value.trim();
        return path.startsWith("/") ? path : "/" + path;
    }

    private boolean isSafeRelativeEndpointPath(String value) {
        String path = safeText(value).trim();
        if (!hasText(path)
                || path.startsWith("//")
                || path.contains("\\")
                || path.contains("?")
                || path.contains("#")
                || path.indexOf('\r') >= 0
                || path.indexOf('\n') >= 0) {
            return false;
        }
        try {
            URI uri = new URI(path);
            return !uri.isAbsolute() && uri.getRawAuthority() == null;
        } catch (URISyntaxException exception) {
            return false;
        }
    }

    private static String normalizeHost(String value) {
        String host = safeText(value).trim();
        if (host.startsWith("[") && host.endsWith("]")) {
            host = host.substring(1, host.length() - 1);
        }
        return host.toLowerCase(Locale.ROOT);
    }

    private static String safeText(String value) {
        return value == null ? "" : value;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
