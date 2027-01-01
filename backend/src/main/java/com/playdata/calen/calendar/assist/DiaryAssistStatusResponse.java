package com.playdata.calen.calendar.assist;

import java.util.List;

/** Never carries provider, URL, model or key details (AI-PROV-01). */
public record DiaryAssistStatusResponse(boolean available, String reason, boolean canConfigure, DiaryAssistLimits limits,
        List<String> unavailableTones) {}
