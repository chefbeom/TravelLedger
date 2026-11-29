package com.playdata.calen.ledger.adapter.out.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.playdata.calen.common.exception.BadRequestException;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.PushbackReader;
import java.nio.charset.StandardCharsets;

/** Collects one complete OpenAI-style SSE answer without exposing partial OCR results. */
final class ImageOpenAiSseCollector {
    private static final int MAX_LINE = 262_144;
    private static final int MAX_EVENT = 1_048_576;
    private static final int MAX_CONTENT = 8_388_608;
    private static final int MAX_EVENTS = 100_000;
    private final ObjectMapper mapper;
    private final StringBuilder content = new StringBuilder();
    private boolean done;
    private int events;

    ImageOpenAiSseCollector(ObjectMapper mapper) { this.mapper = mapper; }

    String collect(InputStream stream) throws IOException {
        StringBuilder data = new StringBuilder();
        boolean errorEvent = false;
        boolean firstLine = true;
        try (PushbackReader reader = new PushbackReader(new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8)), 1)) {
            String line;
            while (!done && (line = boundedLine(reader)) != null) {
                if (firstLine && line.startsWith("\uFEFF")) line = line.substring(1);
                firstLine = false;
                if (line.isEmpty()) {
                    process(data, errorEvent);
                    data.setLength(0);
                    errorEvent = false;
                } else if (line.startsWith("data:")) {
                    String value = line.substring(5);
                    if (value.startsWith(" ")) value = value.substring(1);
                    if (data.length() + value.length() + 1 > MAX_EVENT) throw invalid();
                    if (!data.isEmpty()) data.append('\n');
                    data.append(value);
                } else if (line.startsWith("event:")) {
                    errorEvent = "error".equalsIgnoreCase(line.substring(6).trim());
                }
            }
            if (!done && (!data.isEmpty() || errorEvent)) process(data, errorEvent);
        }
        if (!done || content.toString().isBlank()) throw invalid();
        ObjectNode result = mapper.createObjectNode();
        result.putArray("choices").addObject().putObject("message").put("content", content.toString());
        return mapper.writeValueAsString(result);
    }

    private void process(StringBuilder data, boolean errorEvent) throws IOException {
        if (errorEvent) throw invalid();
        if (data.isEmpty()) return;
        if (++events > MAX_EVENTS) throw invalid();
        String value = data.toString();
        if ("[DONE]".equals(value.trim())) { done = true; return; }
        JsonNode event = mapper.readTree(value);
        if (event == null || !event.isObject() || event.hasNonNull("error")) throw invalid();
        for (JsonNode choice : event.path("choices")) {
            if (choice.path("index").asInt(0) != 0) continue;
            String finish = choice.path("finish_reason").asText("");
            if ("length".equals(finish) || "content_filter".equals(finish)) throw invalid();
            JsonNode delta = choice.path("delta");
            if (delta.hasNonNull("refusal")) throw invalid();
            JsonNode part = delta.path("content");
            if (part.isTextual()) {
                if (content.length() + part.textValue().length() > MAX_CONTENT) throw invalid();
                content.append(part.textValue());
            }
        }
    }

    private String boundedLine(PushbackReader reader) throws IOException {
        StringBuilder line = new StringBuilder();
        int c;
        while ((c = reader.read()) != -1) {
            if (c == '\n') return line.toString();
            if (c == '\r') {
                int next = reader.read();
                if (next != -1 && next != '\n') reader.unread(next);
                return line.toString();
            }
            if (line.length() >= MAX_LINE) throw invalid();
            line.append((char) c);
        }
        return line.isEmpty() ? null : line.toString();
    }

    private BadRequestException invalid() {
        return new BadRequestException("AI 이미지 분석의 스트리밍 응답이 실패했거나 완료되지 않았습니다. 다시 시도하거나 관리자에게 문의하세요.");
    }
}
