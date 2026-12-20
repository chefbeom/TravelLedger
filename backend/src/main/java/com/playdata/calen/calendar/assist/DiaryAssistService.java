package com.playdata.calen.calendar.assist;

import com.playdata.calen.calendar.assist.DiaryAssistContextLoader.ContextItem;
import com.playdata.calen.calendar.assist.DiaryAssistPromptBuilder.Prompt;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeature;
import com.playdata.calen.ledger.ai.LedgerAiFeatureConfig;
import com.playdata.calen.ledger.ai.LedgerAiProvider;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Orchestrates one diary draft. Deliberately has no dependency on the diary repository or
 * service: the server never writes the diary (AI-PROV-12).
 */
@Service
public class DiaryAssistService {

    static final String READY = "READY";
    static final String DISABLED = "DISABLED";
    static final String NOT_CONNECTED = "NOT_CONNECTED";
    static final String MISCONFIGURED = "MISCONFIGURED";

    private final LedgerAiAnalysisProperties aiProperties;
    private final DiaryAssistContextLoader contextLoader;
    private final DiaryAssistPromptBuilder promptBuilder;
    private final DiaryAssistAiClient aiClient;
    private final DiaryAssistRateLimiter rateLimiter;

    public DiaryAssistService(
            LedgerAiAnalysisProperties aiProperties,
            DiaryAssistContextLoader contextLoader,
            DiaryAssistPromptBuilder promptBuilder,
            DiaryAssistAiClient aiClient,
            DiaryAssistRateLimiter rateLimiter
    ) {
        this.aiProperties = aiProperties;
        this.contextLoader = contextLoader;
        this.promptBuilder = promptBuilder;
        this.aiClient = aiClient;
        this.rateLimiter = rateLimiter;
    }

    public DiaryAssistStatusResponse status(boolean admin) {
        String reason = reason();
        return new DiaryAssistStatusResponse(READY.equals(reason), reason, admin, DiaryAssistLimits.DEFAULT);
    }

    String reason() {
        if (!aiProperties.isEnabled() || !aiProperties.featureSettings(LedgerAiFeature.DIARY_ASSIST).isEnabled()) {
            return DISABLED;
        }
        LedgerAiFeatureConfig config = aiProperties.featureConfig(LedgerAiFeature.DIARY_ASSIST);
        if (config.provider() == LedgerAiProvider.N8N || config.baseUrl() == null || config.baseUrl().isBlank()) {
            return NOT_CONNECTED;
        }
        if (!aiProperties.isFeatureConfigured(LedgerAiFeature.DIARY_ASSIST)) {
            return MISCONFIGURED;
        }
        return READY;
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public DiaryAssistResponse generate(Long owner, LocalDate date, DiaryAssistRequest request) {
        DiaryAssistInput input = DiaryAssistInput.from(request, DiaryAssistLimits.DEFAULT);
        String reason = reason();
        if (DISABLED.equals(reason)) {
            throw DiaryAssistException.disabled();
        }
        if (!READY.equals(reason)) {
            throw DiaryAssistException.notConnected();
        }
        try (DiaryAssistRateLimiter.Admission ignored = rateLimiter.acquire(owner)) {
            List<ContextItem> items = contextLoader.load(owner, date, input.items(), input.includeAmounts());
            Prompt prompt = promptBuilder.build(date, input, items);
            String text = aiClient.generate(prompt);
            return new DiaryAssistResponse(text, items.size());
        }
    }
}
