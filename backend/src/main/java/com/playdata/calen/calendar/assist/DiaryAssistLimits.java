package com.playdata.calen.calendar.assist;

/** Public input limits; also returned (without any provider detail) by the status endpoint. */
public record DiaryAssistLimits(
        int minKeywordRows,
        int maxKeywords,
        int keywordMaxLength,
        int detailMaxLength,
        int notesMaxLength,
        int maxItems,
        int existingTextMaxLength
) {
    public static final DiaryAssistLimits DEFAULT = new DiaryAssistLimits(2, 12, 40, 300, 1000, 30, 16000);
}
