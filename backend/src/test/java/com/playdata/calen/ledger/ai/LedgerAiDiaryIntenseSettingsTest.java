package com.playdata.calen.ledger.ai;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class LedgerAiDiaryIntenseSettingsTest {

    private static final LedgerAiFeature INTENSE = LedgerAiFeature.DIARY_ASSIST_INTENSE;

    private final LedgerAiAnalysisProperties properties = new LedgerAiAnalysisProperties();

    @Test
    void isOffByDefault() {
        assertThat(properties.getDiaryIntense().isEnabled()).isFalse();
        assertThat(properties.isFeatureConfigured(INTENSE)).isFalse();
        assertThat(properties.featureSettings(INTENSE))
                .isSameAs(properties.getDiaryIntense())
                .isNotSameAs(properties.getDiary());
    }

    @Test
    void nullSettingsMeanOff() {
        properties.getDiaryIntense().setEnabled(true);
        properties.setDiaryIntense(null);
        assertThat(properties.getDiaryIntense()).isNotNull();
        assertThat(properties.getDiaryIntense().isEnabled()).isFalse();
    }

    @Test
    void acceptsBothNames() {
        assertThat(INTENSE.settingKey()).isEqualTo("diary-intense");
        assertThat(LedgerAiFeature.from("diary-intense")).isEqualTo(INTENSE);
        assertThat(LedgerAiFeature.from(" Diary-Assist-Intense ")).isEqualTo(INTENSE);
        assertThat(LedgerAiFeature.from("diary")).isEqualTo(LedgerAiFeature.DIARY_ASSIST);
    }

    @Test
    void describesItsOwnStatus() {
        assertThat(properties.featureStatusMessage(INTENSE)).isEqualTo("Diary assist (intense) is disconnected.");
        var intense = properties.getDiaryIntense();
        intense.setEnabled(true);
        intense.setBaseUrl("https://intense.example.test");
        assertThat(properties.featureStatusMessage(INTENSE))
                .isEqualTo("Diary assist (intense) server URL must use HTTP(S) and an allowed host.");
        properties.setAllowedProviderHosts("intense.example.test");
        assertThat(properties.featureStatusMessage(INTENSE)).isEqualTo("Diary assist (intense) server settings are ready.");
        assertThat(properties.isFeatureConfigured(INTENSE)).isTrue();
    }
}
