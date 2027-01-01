package com.playdata.calen.calendar.assist;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** Validated, normalized, immutable assist input. Lengths are code-point counts. */
public record DiaryAssistInput(
        Mode mode,
        List<Keyword> keywords,
        String notes,
        Tone tone,
        Length length,
        List<Item> items,
        boolean includeAmounts,
        String existingText
) {
    public enum Mode { NEW, CONTINUE }

    public enum Tone { PLAIN, WARM, REFLECTIVE, INTENSE }

    public enum Length { SHORT, MEDIUM, LONG }

    /** Declaration order is the tie-break order used when sorting day items. */
    public enum Kind { EVENT, LEDGER_ENTRY, TRAVEL_RECORD, PLACE_VISIT }

    public record Keyword(String text, String detail) {}

    public record Item(Kind kind, Long id) {}

    public static DiaryAssistInput from(DiaryAssistRequest request, DiaryAssistLimits limits) {
        if (request == null) {
            throw DiaryAssistException.invalid(null, "요청 형식을 확인해 주세요.");
        }
        Mode mode = parseEnum(Mode.class, request.mode(), Mode.NEW, "mode", "작성 방식을 확인해 주세요.");
        Tone tone = parseEnum(Tone.class, request.tone(), Tone.PLAIN, "tone", "분위기를 확인해 주세요.");
        Length length = parseEnum(Length.class, request.length(), Length.MEDIUM, "length", "분량을 확인해 주세요.");

        List<Keyword> keywords = keywords(request.keywords(), limits);

        String notes = request.notes() == null ? "" : request.notes().trim();
        if (count(notes) > limits.notesMaxLength()) {
            throw DiaryAssistException.invalid("notes", "전체 메모는 4,000자까지 입력할 수 있습니다.");
        }
        if (keywords.isEmpty() && notes.isEmpty()) {
            throw DiaryAssistException.invalid("notes", "전체 메모나 키워드 중 하나는 입력해 주세요.");
        }

        List<Item> items = items(request.items(), limits);

        String existingText = request.existingText();
        if (existingText != null && count(existingText) > limits.existingTextMaxLength()) {
            throw DiaryAssistException.invalid("existingText", "기존 일기는 16,000자까지 보낼 수 있습니다.");
        }
        if (mode == Mode.CONTINUE && (existingText == null || existingText.isBlank())) {
            throw DiaryAssistException.invalid("existingText", "이어 쓰기에는 지금까지 쓴 일기가 필요합니다.");
        }
        if (existingText != null && existingText.isBlank()) {
            existingText = null;
        }
        return new DiaryAssistInput(mode, keywords, notes, tone, length, items,
                Boolean.TRUE.equals(request.includeAmounts()), existingText);
    }

    private static List<Keyword> keywords(List<DiaryAssistRequest.Keyword> requested, DiaryAssistLimits limits) {
        if (requested == null || requested.isEmpty()) {
            return List.of();
        }
        if (requested.size() > limits.maxKeywords()) {
            throw DiaryAssistException.invalid("keywords", "키워드는 12개까지 넣을 수 있습니다.");
        }
        List<Keyword> result = new ArrayList<>(requested.size());
        for (int i = 0; i < requested.size(); i++) {
            DiaryAssistRequest.Keyword keyword = requested.get(i);
            String text = keyword == null || keyword.text() == null ? "" : keyword.text().trim();
            String detail = keyword == null || keyword.detail() == null ? "" : keyword.detail().trim();
            if (text.isEmpty()) {
                throw DiaryAssistException.invalid("keywords[" + i + "].text", "키워드를 입력해 주세요.");
            }
            if (count(text) > limits.keywordMaxLength()) {
                throw DiaryAssistException.invalid("keywords[" + i + "].text", "키워드는 40자까지 입력할 수 있습니다.");
            }
            if (count(detail) > limits.detailMaxLength()) {
                throw DiaryAssistException.invalid("keywords[" + i + "].detail", "세부 내용은 300자까지 입력할 수 있습니다.");
            }
            result.add(new Keyword(text, detail));
        }
        return List.copyOf(result);
    }

    private static List<Item> items(List<DiaryAssistRequest.Item> requested, DiaryAssistLimits limits) {
        if (requested == null || requested.isEmpty()) {
            return List.of();
        }
        if (requested.size() > limits.maxItems()) {
            throw DiaryAssistException.invalid("items", "기록은 30개까지 보낼 수 있습니다.");
        }
        Set<Item> unique = new LinkedHashSet<>();
        for (int i = 0; i < requested.size(); i++) {
            DiaryAssistRequest.Item item = requested.get(i);
            String field = "items[" + i + "]";
            if (item == null || item.kind() == null) {
                throw DiaryAssistException.invalid(field, "기록 종류를 확인해 주세요.");
            }
            Kind kind = parseEnum(Kind.class, item.kind(), null, field, "기록 종류를 확인해 주세요.");
            if (item.id() == null || item.id() <= 0) {
                throw DiaryAssistException.invalid(field, "기록 번호를 확인해 주세요.");
            }
            unique.add(new Item(kind, item.id()));
        }
        return List.copyOf(unique);
    }

    private static <E extends Enum<E>> E parseEnum(Class<E> type, String raw, E fallback, String field, String message) {
        if (raw == null || raw.isBlank()) {
            if (fallback == null) {
                throw DiaryAssistException.invalid(field, message);
            }
            return fallback;
        }
        try {
            return Enum.valueOf(type, raw.trim());
        } catch (IllegalArgumentException exception) {
            throw DiaryAssistException.invalid(field, message);
        }
    }

    static int count(String value) {
        return value == null ? 0 : value.codePointCount(0, value.length());
    }
}
