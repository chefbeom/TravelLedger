package com.playdata.calen.calendar.assist;

import java.util.List;

public record DiaryAssistRequest(
        String mode,
        List<Keyword> keywords,
        String notes,
        String tone,
        String length,
        List<Item> items,
        Boolean includeAmounts,
        String existingText
) {
    public record Keyword(String text, String detail) {}

    public record Item(String kind, Long id) {}
}
