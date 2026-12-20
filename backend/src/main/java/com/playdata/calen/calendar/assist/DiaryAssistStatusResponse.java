package com.playdata.calen.calendar.assist;

/** Never carries provider, URL, model or key details (AI-PROV-01). */
public record DiaryAssistStatusResponse(boolean available, String reason, boolean canConfigure, DiaryAssistLimits limits) {}
