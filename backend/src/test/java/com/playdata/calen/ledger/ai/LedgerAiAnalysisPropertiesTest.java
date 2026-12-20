package com.playdata.calen.ledger.ai;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class LedgerAiAnalysisPropertiesTest {

    @Test
    void autoLmStudioModelKeepsProviderConfigured() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setEnabled(true);
        properties.setModel("auto");

        assertThat(properties.isLmStudioModelAuto()).isTrue();
        assertThat(properties.normalizedLmStudioModel()).isEmpty();
        assertThat(properties.isLmStudioConfigured()).isTrue();
        assertThat(properties.isConfigured()).isTrue();
        assertThat(properties.statusMessage()).contains("/v1/models");
    }

    @Test
    void normalizesLmStudioEndpointPaths() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setLmStudioModelsPath("api/v1/models");
        properties.setLmStudioChatPath("api/v1/chat");
        properties.setModel(" qwen2.5 ");

        assertThat(properties.normalizedLmStudioModelsPath()).isEqualTo("/api/v1/models");
        assertThat(properties.normalizedLmStudioChatPath()).isEqualTo("/api/v1/chat");
        assertThat(properties.isLmStudioModelAuto()).isFalse();
        assertThat(properties.normalizedLmStudioModel()).isEqualTo("qwen2.5");
    }
    @Test
    void allowsAnyProviderHostWhenAllowlistIsNotEnforced() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setEnabled(true);
        properties.setEnforceProviderUrlAllowlist(false);
        properties.setLmStudioBaseUrl("http://169.254.169.254/latest/meta-data");

        assertThat(properties.isLmStudioConfigured()).isTrue();
        assertThat(properties.isConfigured()).isTrue();
    }

    @Test
    void rejectsNonHttpAndCredentialBearingProviderUrlsEvenWithoutAllowlist() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setEnforceProviderUrlAllowlist(false);

        assertThat(properties.isProviderUrlAllowed("file:///etc/passwd")).isFalse();
        assertThat(properties.isProviderUrlAllowed("ftp://localhost/resource")).isFalse();
        assertThat(properties.isProviderUrlAllowed("http://user:password@localhost:1234")).isFalse();
    }

    @Test
    void rejectsHostOverridingLmStudioEndpointPaths() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setLmStudioChatPath("//169.254.169.254/latest/meta-data");
        properties.setLmStudioModelsPath("https://169.254.169.254/models");

        assertThat(properties.hasSafeLmStudioEndpointPaths()).isFalse();
        assertThat(properties.normalizedLmStudioChatPath()).isEqualTo("/v1/chat/completions");
        assertThat(properties.normalizedLmStudioModelsPath()).isEqualTo("/v1/models");
        assertThat(properties.isLmStudioConfigured()).isFalse();
    }

    @Test
    void rejectsDisallowedLmStudioHostWhenAllowlistIsEnforced() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setEnabled(true);
        properties.setEnforceProviderUrlAllowlist(true);
        properties.setAllowedProviderHosts("localhost,127.0.0.1");
        properties.setLmStudioBaseUrl("http://169.254.169.254/latest/meta-data");

        assertThat(properties.isProviderUrlAllowed(properties.getLmStudioBaseUrl())).isFalse();
        assertThat(properties.isLmStudioConfigured()).isFalse();
        assertThat(properties.isConfigured()).isFalse();
        assertThat(properties.statusMessage()).contains("allowlist");
    }

    @Test
    void allowsConfiguredLmStudioHostWhenAllowlistIsEnforced() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setEnabled(true);
        properties.setEnforceProviderUrlAllowlist(true);
        properties.setAllowedProviderHosts(" localhost, LMSTUDIO.local ");
        properties.setLmStudioBaseUrl("http://lmstudio.local:1234");

        assertThat(properties.isProviderUrlAllowed(properties.getLmStudioBaseUrl())).isTrue();
        assertThat(properties.isConfigured()).isTrue();
    }

    @Test
    void allowsBracketedIpv6N8nHostWhenAllowlistIsEnforced() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setEnabled(true);
        properties.setProvider("n8n");
        properties.setEnforceProviderUrlAllowlist(true);
        properties.setAllowedProviderHosts("::1,localhost");
        properties.setWorkflowUrl("http://[::1]:5678/webhook/travelledger-ledger-ai");

        assertThat(properties.isProviderUrlAllowed(properties.getWorkflowUrl())).isTrue();
        assertThat(properties.isConfigured()).isTrue();
    }

    @Test
    void rejectsInvalidProviderUrlWhenAllowlistIsEnforced() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setEnabled(true);
        properties.setEnforceProviderUrlAllowlist(true);
        properties.setAllowedProviderHosts("localhost");
        properties.setLmStudioBaseUrl("not a uri");

        assertThat(properties.isProviderUrlAllowed(properties.getLmStudioBaseUrl())).isFalse();
        assertThat(properties.isConfigured()).isFalse();
    }

    @Test
    void configuresOpenAiWithOfficialApiHostAndExplicitModel() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setEnabled(true);
        properties.setProvider("openai");
        properties.setAllowedProviderHosts("api.openai.com");
        properties.setOpenAiBaseUrl("https://api.openai.com");
        properties.setOpenAiApiKey("test-openai-key");
        properties.setModel("gpt-4.1-mini");

        assertThat(properties.provider()).isEqualTo(LedgerAiProvider.OPENAI);
        assertThat(properties.isOpenAiConfigured()).isTrue();
        assertThat(properties.isConfigured()).isTrue();
        assertThat(properties.activeOpenAiCompatibleBaseUrl()).isEqualTo("https://api.openai.com");
        assertThat(properties.activeOpenAiCompatibleChatPath()).isEqualTo("/v1/chat/completions");
        assertThat(properties.activeOpenAiCompatibleModelsPath()).isEqualTo("/v1/models");
        assertThat(properties.openAiCompatibleProviderLabel()).isEqualTo("OpenAI API");
    }

    @Test
    void requiresAnOpenAiApiKeyAndExplicitModel() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setEnabled(true);
        properties.setProvider("openai");
        properties.setAllowedProviderHosts("api.openai.com");
        properties.setOpenAiBaseUrl("https://api.openai.com");
        properties.setModel("auto");

        assertThat(properties.isOpenAiConfigured()).isFalse();
        assertThat(properties.statusMessage()).contains("API key");

        properties.setOpenAiApiKey("test-openai-key");

        assertThat(properties.isOpenAiConfigured()).isFalse();
        assertThat(properties.statusMessage()).contains("model is required");
    }
    @Test
    void resolvesLedgerAndImageProfilesIndependently() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setAllowedProviderHosts("api.openai.com,ollama.local,lmstudio.local");

        properties.getLedger().setProvider("openai");
        properties.getLedger().setBaseUrl("https://api.openai.com");
        properties.getLedger().setModel("gpt-4.1-mini");
        properties.getLedger().setApiKey("ledger-key");

        properties.getImage().setProvider("ollama");
        properties.getImage().setBaseUrl("http://ollama.local:11434");
        properties.getImage().setModel("llama3.2-vision");

        properties.getExcel().setProvider("lmstudio");
        properties.getExcel().setBaseUrl("http://lmstudio.local:1234");
        properties.getExcel().setModel("qwen2.5");

        LedgerAiFeatureConfig ledger = properties.featureConfig(LedgerAiFeature.LEDGER_ANALYSIS);
        LedgerAiFeatureConfig image = properties.featureConfig(LedgerAiFeature.IMAGE_ANALYSIS);
        LedgerAiFeatureConfig excel = properties.featureConfig(LedgerAiFeature.EXCEL_IMPORT);

        assertThat(ledger.provider()).isEqualTo(LedgerAiProvider.OPENAI);
        assertThat(ledger.baseUrl()).isEqualTo("https://api.openai.com");
        assertThat(ledger.apiKey()).isEqualTo("ledger-key");
        assertThat(image.provider()).isEqualTo(LedgerAiProvider.OLLAMA);
        assertThat(image.chatPath()).isEqualTo("/api/chat");
        assertThat(image.modelsPath()).isEqualTo("/api/tags");
        assertThat(excel.provider()).isEqualTo(LedgerAiProvider.LMSTUDIO);
        assertThat(excel.chatPath()).isEqualTo("/v1/chat/completions");
        assertThat(excel.modelsPath()).isEqualTo("/v1/models");
        assertThat(properties.isFeatureConfigured(LedgerAiFeature.LEDGER_ANALYSIS)).isTrue();
        assertThat(properties.isFeatureConfigured(LedgerAiFeature.IMAGE_ANALYSIS)).isTrue();
        assertThat(properties.isFeatureConfigured(LedgerAiFeature.EXCEL_IMPORT)).isTrue();
    }

    @Test
    void resolvesExcelProfilesForOpenAiAndOllama() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setAllowedProviderHosts("api.openai.com,ollama.local");

        properties.getExcel().setProvider("openai");
        properties.getExcel().setBaseUrl("https://api.openai.com");
        properties.getExcel().setModel("gpt-4.1-mini");
        properties.getExcel().setApiKey("excel-openai-key");

        LedgerAiFeatureConfig openAi = properties.featureConfig(LedgerAiFeature.EXCEL_IMPORT);

        assertThat(openAi.provider()).isEqualTo(LedgerAiProvider.OPENAI);
        assertThat(openAi.chatPath()).isEqualTo("/v1/chat/completions");
        assertThat(openAi.modelsPath()).isEqualTo("/v1/models");
        assertThat(properties.isFeatureConfigured(LedgerAiFeature.EXCEL_IMPORT)).isTrue();

        properties.getExcel().setProvider("ollama");
        properties.getExcel().setBaseUrl("http://ollama.local:11434");
        properties.getExcel().setModel("qwen2.5");
        properties.getExcel().setApiKey("");

        LedgerAiFeatureConfig ollama = properties.featureConfig(LedgerAiFeature.EXCEL_IMPORT);

        assertThat(ollama.provider()).isEqualTo(LedgerAiProvider.OLLAMA);
        assertThat(ollama.chatPath()).isEqualTo("/api/chat");
        assertThat(ollama.modelsPath()).isEqualTo("/api/tags");
        assertThat(properties.isFeatureConfigured(LedgerAiFeature.EXCEL_IMPORT)).isTrue();
    }

    @Test
    void featureProfileFallsBackToLegacySettingsUntilConfigured() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setProvider("lmstudio");
        properties.setLmStudioBaseUrl("http://localhost:1234");
        properties.setModel("qwen2.5-vl");

        LedgerAiFeatureConfig image = properties.featureConfig(LedgerAiFeature.IMAGE_ANALYSIS);

        assertThat(image.provider()).isEqualTo(LedgerAiProvider.LMSTUDIO);
        assertThat(image.baseUrl()).isEqualTo("http://localhost:1234");
        assertThat(image.model()).isEqualTo("qwen2.5-vl");
    }

    @Test
    void diaryFeatureDisabledByDefault() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setLmStudioBaseUrl("http://localhost:1234");

        assertThat(properties.getDiary().isEnabled()).isFalse();
        assertThat(properties.featureSettings(LedgerAiFeature.DIARY_ASSIST)).isSameAs(properties.getDiary());
        assertThat(properties.isFeatureConfigured(LedgerAiFeature.DIARY_ASSIST)).isFalse();
        assertThat(properties.featureStatusMessage(LedgerAiFeature.DIARY_ASSIST)).startsWith("Diary assist").contains("disconnected");
        properties.setDiary(null);
        assertThat(properties.getDiary().isEnabled()).isFalse();
        // the other features keep their enabled-by-default behavior
        assertThat(properties.getLedger().isEnabled()).isTrue();
    }

    @Test
    void diaryFeatureFallsBackToLegacyOnlyWhenEnabled() {
        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setProvider("lmstudio");
        properties.setLmStudioBaseUrl("http://localhost:1234");
        properties.setModel("legacy-model");

        assertThat(properties.featureConfig(LedgerAiFeature.DIARY_ASSIST).baseUrl()).isEqualTo("http://localhost:1234");
        assertThat(properties.isFeatureConfigured(LedgerAiFeature.DIARY_ASSIST)).isFalse();
        properties.getDiary().setEnabled(true);
        assertThat(properties.isFeatureConfigured(LedgerAiFeature.DIARY_ASSIST)).isTrue();
        assertThat(properties.featureConfig(LedgerAiFeature.DIARY_ASSIST).model()).isEqualTo("legacy-model");
    }

    @Test
    void fromParsesDiaryAliases() {
        assertThat(LedgerAiFeature.from("diary")).isEqualTo(LedgerAiFeature.DIARY_ASSIST);
        assertThat(LedgerAiFeature.from(" Diary-Assist ")).isEqualTo(LedgerAiFeature.DIARY_ASSIST);
        assertThat(LedgerAiFeature.DIARY_ASSIST.settingKey()).isEqualTo("diary");
        assertThat(LedgerAiFeature.from("ocr")).isEqualTo(LedgerAiFeature.IMAGE_ANALYSIS);
        assertThat(LedgerAiFeature.from("unknown")).isEqualTo(LedgerAiFeature.LEDGER_ANALYSIS);
    }

    @Test
    void isHostAllowedMatchesExistingRule() {
        assertThat(LedgerAiAnalysisProperties.isHostAllowed("http://localhost:1234", "localhost,127.0.0.1")).isTrue();
        assertThat(LedgerAiAnalysisProperties.isHostAllowed("http://LOCALHOST:1234/v1", " localhost ")).isTrue();
        assertThat(LedgerAiAnalysisProperties.isHostAllowed("http://[::1]:1234", "localhost,::1")).isTrue();
        assertThat(LedgerAiAnalysisProperties.isHostAllowed("http://169.254.169.254/latest", "localhost,127.0.0.1")).isFalse();
        assertThat(LedgerAiAnalysisProperties.isHostAllowed("ftp://localhost", "localhost")).isFalse();
        assertThat(LedgerAiAnalysisProperties.isHostAllowed("http://user:pw@localhost", "localhost")).isFalse();
        assertThat(LedgerAiAnalysisProperties.isHostAllowed("not a url", "localhost")).isFalse();
        assertThat(LedgerAiAnalysisProperties.isHostAllowed("http://localhost", null)).isFalse();

        LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();
        properties.setAllowedProviderHosts("localhost");
        assertThat(properties.isProviderUrlAllowed("http://localhost:1")).isEqualTo(LedgerAiAnalysisProperties.isHostAllowed("http://localhost:1", "localhost"));
        assertThat(properties.isProviderUrlAllowed("http://other.example.test")).isFalse();
        properties.setEnforceProviderUrlAllowlist(false);
        assertThat(properties.isProviderUrlAllowed("http://other.example.test")).isTrue();
        assertThat(properties.isProviderUrlAllowed("ftp://other.example.test")).isFalse();
    }
}
