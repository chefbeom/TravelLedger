package com.playdata.calen.calendar.assist;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.ledger.domain.policy.LedgerAiRemoteResponseValidator;
import java.util.regex.Pattern;

/** Pure output contract: provider text in, plain advisory diary text out, or {@code badOutput}. */
public final class DiaryAssistOutputPolicy {

    private static final int MAX_OUTPUT_LENGTH = 6000;
    private static final int MIN_OUTPUT_LENGTH = 20;

    private static final ObjectMapper JSON = new ObjectMapper().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final Pattern THINK_BLOCK = Pattern.compile("(?is)<think>.*?</think>");
    private static final Pattern THINK_UNCLOSED = Pattern.compile("(?is)<think>.*$");
    private static final Pattern FENCE_START = Pattern.compile("^```[A-Za-z]*[ \\t]*\\n?");
    private static final Pattern FENCE_END = Pattern.compile("\\n?[ \\t]*```$");
    private static final Pattern INVISIBLE = Pattern.compile("[\\u200B-\\u200F\\u202A-\\u202E\\u2066-\\u2069\\uFEFF]");
    private static final Pattern CONTROL = Pattern.compile("[\\p{Cc}&&[^\\n]]");
    private static final Pattern TRAILING_SPACE = Pattern.compile("(?m)[ ]+$");
    private static final Pattern BLANK_RUN = Pattern.compile("\\n{3,}");
    private static final Pattern MARKDOWN_PREFIX = Pattern.compile("(?m)^(?:#{1,6}[ ]+|[-*][ ]+)");
    private static final Pattern URL = Pattern.compile("(?i)https?://\\S+");

    private DiaryAssistOutputPolicy() {
    }

    public static String requireUsable(String rawContent) {
        if (rawContent == null) {
            throw DiaryAssistException.badOutput();
        }
        String content = THINK_BLOCK.matcher(rawContent.trim()).replaceAll("");
        content = THINK_UNCLOSED.matcher(content).replaceAll("").trim();
        content = FENCE_END.matcher(FENCE_START.matcher(content).replaceFirst("")).replaceFirst("").trim();

        String diary = extractDiary(content);
        diary = normalize(diary);
        if (LedgerAiRemoteResponseValidator.containsUnsafeText(diary)) {
            throw DiaryAssistException.badOutput();
        }
        diary = normalize(URL.matcher(diary).replaceAll(""));
        int length = diary.codePointCount(0, diary.length());
        if (length < MIN_OUTPUT_LENGTH || length > MAX_OUTPUT_LENGTH) {
            throw DiaryAssistException.badOutput();
        }
        return diary;
    }

    private static String extractDiary(String content) {
        if (content.isEmpty()) {
            throw DiaryAssistException.badOutput();
        }
        JsonNode node;
        try {
            node = JSON.readTree(content);
        } catch (JsonProcessingException exception) {
            if (content.indexOf('{') >= 0) {
                throw DiaryAssistException.badOutput();
            }
            return content;
        }
        if (node == null || node.isMissingNode()) {
            throw DiaryAssistException.badOutput();
        }
        if (node.isObject()) {
            JsonNode ok = node.get("ok");
            JsonNode diary = node.get("diary");
            if (ok == null || !ok.isBoolean() || !ok.booleanValue() || diary == null || !diary.isTextual()) {
                throw DiaryAssistException.badOutput();
            }
            return diary.textValue();
        }
        if (node.isTextual()) {
            return node.textValue();
        }
        throw DiaryAssistException.badOutput();
    }

    private static String normalize(String value) {
        String text = value.replace("\r\n", "\n").replace('\r', '\n').replace('\t', ' ');
        text = INVISIBLE.matcher(text).replaceAll("");
        text = CONTROL.matcher(text).replaceAll("");
        text = TRAILING_SPACE.matcher(text).replaceAll("");
        text = MARKDOWN_PREFIX.matcher(text).replaceAll("");
        text = BLANK_RUN.matcher(text).replaceAll("\n\n");
        return text.trim();
    }
}
