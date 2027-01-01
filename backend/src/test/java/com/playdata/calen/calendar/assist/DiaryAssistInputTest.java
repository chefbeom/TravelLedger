package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.Test;

class DiaryAssistInputTest {

    private static final DiaryAssistLimits LIMITS = DiaryAssistLimits.DEFAULT;

    private static DiaryAssistRequest request(List<DiaryAssistRequest.Keyword> keywords) {
        return new DiaryAssistRequest(null, keywords, null, null, null, null, null, null);
    }

    private static List<DiaryAssistRequest.Keyword> one() {
        return List.of(new DiaryAssistRequest.Keyword("동네 빵집", null));
    }

    private static void assertInvalid(DiaryAssistRequest request, String field) {
        assertThatThrownBy(() -> DiaryAssistInput.from(request, LIMITS))
                .isInstanceOfSatisfying(DiaryAssistException.class, exception -> {
                    assertThat(exception.code()).isEqualTo("DIARY_ASSIST_INVALID");
                    assertThat(exception.field()).isEqualTo(field);
                    assertThat(exception.status().value()).isEqualTo(400);
                });
    }

    @Test
    void acceptsMinimalRequestWithDefaults() {
        DiaryAssistInput input = DiaryAssistInput.from(request(one()), LIMITS);
        assertThat(input.mode()).isEqualTo(DiaryAssistInput.Mode.NEW);
        assertThat(input.tone()).isEqualTo(DiaryAssistInput.Tone.PLAIN);
        assertThat(input.length()).isEqualTo(DiaryAssistInput.Length.MEDIUM);
        assertThat(input.items()).isEmpty();
        assertThat(input.includeAmounts()).isFalse();
        assertThat(input.existingText()).isNull();
        assertThat(input.keywords().get(0).detail()).isEmpty();
    }

    @Test
    void requiresNotesOrKeyword() {
        for (List<DiaryAssistRequest.Keyword> none : Arrays.asList(null, List.<DiaryAssistRequest.Keyword>of())) {
            for (String notes : Arrays.asList(null, "", "  \n\t ")) {
                assertInvalid(new DiaryAssistRequest(null, none, notes, null, null, null, null, null), "notes");
            }
        }
        assertThatThrownBy(() -> DiaryAssistInput.from(request(List.of()), LIMITS))
                .hasMessage("전체 메모나 키워드 중 하나는 입력해 주세요.");
    }

    @Test
    void acceptsNotesWithoutKeywords() {
        for (List<DiaryAssistRequest.Keyword> none : Arrays.asList(null, List.<DiaryAssistRequest.Keyword>of())) {
            DiaryAssistInput input = DiaryAssistInput.from(new DiaryAssistRequest(null, none, " 산책을 했다. ", null, null, null, null, null), LIMITS);
            assertThat(input.keywords()).isEmpty();
            assertThat(input.notes()).isEqualTo("산책을 했다.");
        }
    }

    @Test
    void rejectsThirteenKeywords() {
        List<DiaryAssistRequest.Keyword> many = new ArrayList<>();
        for (int i = 0; i < 13; i++) many.add(new DiaryAssistRequest.Keyword("k" + i, null));
        assertInvalid(request(many), "keywords");
    }

    @Test
    void rejectsKeywordOver40CodePoints() {
        String emoji = "😀".repeat(40) + "a";
        assertThat(emoji.length()).isGreaterThan(41);
        assertInvalid(request(List.of(new DiaryAssistRequest.Keyword(emoji, null))), "keywords[0].text");
        assertThat(DiaryAssistInput.from(request(List.of(new DiaryAssistRequest.Keyword("😀".repeat(40), null))), LIMITS).keywords()).hasSize(1);
    }

    @Test
    void rejectsBlankKeywordText() {
        assertInvalid(request(List.of(new DiaryAssistRequest.Keyword("  ", "x"))), "keywords[0].text");
    }

    @Test
    void rejectsDetailOver300() {
        assertInvalid(request(List.of(new DiaryAssistRequest.Keyword("a", "x".repeat(301)))), "keywords[0].detail");
    }

    @Test
    void rejectsNotesOver4000() {
        assertThat(DiaryAssistInput.from(notesOnly("n".repeat(4000)), LIMITS).notes()).hasSize(4000);
        assertThat(DiaryAssistInput.count(DiaryAssistInput.from(notesOnly("😀".repeat(4000)), LIMITS).notes())).isEqualTo(4000);
        assertInvalid(notesOnly("n".repeat(4001)), "notes");
        assertThatThrownBy(() -> DiaryAssistInput.from(notesOnly("n".repeat(4001)), LIMITS))
                .hasMessage("전체 메모는 4,000자까지 입력할 수 있습니다.");
    }

    private static DiaryAssistRequest notesOnly(String notes) {
        return new DiaryAssistRequest(null, null, notes, null, null, null, null, null);
    }

    @Test
    void rejectsUnknownToneAndLengthAndMode() {
        assertInvalid(new DiaryAssistRequest(null, one(), null, "ANGRY", null, null, null, null), "tone");
        assertInvalid(new DiaryAssistRequest(null, one(), null, null, "HUGE", null, null, null), "length");
        assertInvalid(new DiaryAssistRequest("REWRITE", one(), null, null, null, null, null, null), "mode");
    }

    @Test
    void acceptsEveryToneAndRejectsOtherSpellings() {
        for (String name : List.of("PLAIN", "WARM", "REFLECTIVE", "INTENSE")) {
            DiaryAssistInput input = DiaryAssistInput.from(new DiaryAssistRequest(null, one(), null, name, null, null, null, null), LIMITS);
            assertThat(input.tone()).isEqualTo(DiaryAssistInput.Tone.valueOf(name));
        }
        assertThat(DiaryAssistInput.from(new DiaryAssistRequest(null, one(), null, "  ", null, null, null, null), LIMITS).tone())
                .isEqualTo(DiaryAssistInput.Tone.PLAIN);
        assertInvalid(new DiaryAssistRequest(null, one(), null, "intense", null, null, null, null), "tone");
        assertInvalid(new DiaryAssistRequest(null, one(), null, "진하게", null, null, null, null), "tone");
    }

    @Test
    void rejectsThirtyOneItems() {
        List<DiaryAssistRequest.Item> items = new ArrayList<>();
        for (long i = 1; i <= 31; i++) items.add(new DiaryAssistRequest.Item("EVENT", i));
        assertInvalid(new DiaryAssistRequest(null, one(), null, null, null, items, null, null), "items");
    }

    @Test
    void rejectsNonPositiveIdAndUnknownKind() {
        assertInvalid(new DiaryAssistRequest(null, one(), null, null, null, List.of(new DiaryAssistRequest.Item("EVENT", 0L)), null, null), "items[0]");
        assertInvalid(new DiaryAssistRequest(null, one(), null, null, null, List.of(new DiaryAssistRequest.Item("MEMO", 1L)), null, null), "items[0]");
    }

    @Test
    void dedupesItems() {
        var items = List.of(new DiaryAssistRequest.Item("EVENT", 3L), new DiaryAssistRequest.Item("EVENT", 3L), new DiaryAssistRequest.Item("LEDGER_ENTRY", 3L));
        DiaryAssistInput input = DiaryAssistInput.from(new DiaryAssistRequest(null, one(), null, null, null, items, null, null), LIMITS);
        assertThat(input.items()).hasSize(2);
    }

    @Test
    void continueRequiresExistingText() {
        assertInvalid(new DiaryAssistRequest("CONTINUE", one(), null, null, null, null, null, null), "existingText");
        assertInvalid(new DiaryAssistRequest("CONTINUE", one(), null, null, null, null, null, "   "), "existingText");
        assertThat(DiaryAssistInput.from(new DiaryAssistRequest("CONTINUE", one(), null, null, null, null, null, "아침"), LIMITS).existingText()).isEqualTo("아침");
    }

    @Test
    void rejectsExistingTextOver16000() {
        assertInvalid(new DiaryAssistRequest(null, one(), null, null, null, null, null, "a".repeat(16001)), "existingText");
    }
}
