package com.playdata.calen.calendar.assist;

import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeature;

/** The only place that maps a diary tone to an AI connection. */
final class DiaryAssistConnection {
    private DiaryAssistConnection() {}

    static LedgerAiFeature forTone(DiaryAssistInput.Tone tone, LedgerAiAnalysisProperties properties) {
        boolean dedicated = tone == DiaryAssistInput.Tone.INTENSE
                && properties.featureSettings(LedgerAiFeature.DIARY_ASSIST_INTENSE).isEnabled();
        return dedicated ? LedgerAiFeature.DIARY_ASSIST_INTENSE : LedgerAiFeature.DIARY_ASSIST;
    }
}
