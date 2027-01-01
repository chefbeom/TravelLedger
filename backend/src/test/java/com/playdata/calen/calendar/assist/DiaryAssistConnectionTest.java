package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;

import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeature;
import org.junit.jupiter.api.Test;

class DiaryAssistConnectionTest {

    @Test
    void onlyIntenseWithTheDedicatedConnectionOnUsesIt() {
        for (boolean dedicated : new boolean[] {false, true}) {
            var properties = new LedgerAiAnalysisProperties();
            properties.getDiaryIntense().setEnabled(dedicated);
            for (var tone : DiaryAssistInput.Tone.values()) {
                var expected = dedicated && tone == DiaryAssistInput.Tone.INTENSE
                        ? LedgerAiFeature.DIARY_ASSIST_INTENSE
                        : LedgerAiFeature.DIARY_ASSIST;
                assertThat(DiaryAssistConnection.forTone(tone, properties))
                        .as("%s, dedicated %s", tone, dedicated)
                        .isEqualTo(expected);
            }
        }
    }
}
