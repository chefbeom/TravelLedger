package com.playdata.calen.calendar.assist;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.playdata.calen.calendar.pins.DiaryPlaceNames;
import com.playdata.calen.ledger.domain.policy.LedgerAiRemoteResponseValidator;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Pure output contract for place suggestions: names only. A suggestion survives only when its name is grounded in
 * the submitted text or in a submitted ledger title; coordinates are never read from the model.
 */
public final class DiaryPlaceOutputPolicy {

    /** A validated model suggestion, before merging and coordinate resolution. */
    public record RawPlace(String name, String textQuote, List<Long> ledgerIds) {}

    static final int NAME_MAX = 60;
    static final int MAX_LEDGER_IDS = 5;
    private static final int MAX_ITEMS_READ = 50;

    private static final ObjectMapper JSON = new ObjectMapper().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final Pattern THINK_BLOCK = Pattern.compile("(?is)<think>.*?</think>");
    private static final Pattern THINK_UNCLOSED = Pattern.compile("(?is)<think>.*$");
    private static final Pattern FENCE_START = Pattern.compile("^```[A-Za-z]*[ \\t]*\\n?");
    private static final Pattern FENCE_END = Pattern.compile("\\n?[ \\t]*```$");
    private static final Pattern FORBIDDEN_NAME = Pattern.compile("(?i)https?://|www\\.|[\\[\\]*#`<>]");

    private DiaryPlaceOutputPolicy() {
    }

    /** JSON schema sent to the provider. Deliberately has no coordinate or address fields. */
    public static ObjectNode schema(ObjectMapper mapper) {
        ObjectNode definition = mapper.createObjectNode();
        definition.put("type", "object");
        definition.put("additionalProperties", false);
        definition.putArray("required").add("places");
        ObjectNode places = definition.putObject("properties").putObject("places");
        places.put("type", "array");
        places.put("maxItems", 8);
        ObjectNode item = places.putObject("items");
        item.put("type", "object");
        item.put("additionalProperties", false);
        ArrayNode required = item.putArray("required");
        required.add("name");
        required.add("textQuote");
        required.add("ledgerIds");
        ObjectNode fields = item.putObject("properties");
        fields.putObject("name").put("type", "string");
        fields.putObject("textQuote").put("type", "string");
        fields.putObject("ledgerIds").put("type", "array").putObject("items").put("type", "integer");
        return definition;
    }

    public static List<RawPlace> parse(String rawContent, String originalText, Map<Long, String> ledgerTitles) {
        if (rawContent == null) {
            throw DiaryAssistException.badOutput();
        }
        String content = THINK_BLOCK.matcher(rawContent.trim()).replaceAll("");
        content = THINK_UNCLOSED.matcher(content).replaceAll("").trim();
        content = FENCE_END.matcher(FENCE_START.matcher(content).replaceFirst("")).replaceFirst("").trim();
        if (content.isEmpty() || LedgerAiRemoteResponseValidator.containsUnsafeText(content)) {
            throw DiaryAssistException.badOutput();
        }
        JsonNode root;
        try {
            root = JSON.readTree(content);
        } catch (JsonProcessingException exception) {
            throw DiaryAssistException.badOutput();
        }
        if (root == null || !root.isObject() || !root.path("places").isArray()) {
            throw DiaryAssistException.badOutput();
        }
        String text = originalText == null ? "" : originalText;
        Map<Long, String> titles = ledgerTitles == null ? Map.of() : ledgerTitles;
        List<RawPlace> result = new ArrayList<>();
        int read = 0;
        for (JsonNode item : root.path("places")) {
            if (++read > MAX_ITEMS_READ) {
                break;
            }
            RawPlace place = item.isObject() ? accept(item, text, titles) : null;
            if (place != null) {
                result.add(place);
            }
        }
        return result;
    }

    private static RawPlace accept(JsonNode item, String text, Map<Long, String> titles) {
        JsonNode nameNode = item.get("name");
        if (nameNode == null || !nameNode.isTextual()) {
            return null;
        }
        String name = cleanName(nameNode.textValue());
        if (name.isEmpty() || length(name) > NAME_MAX || FORBIDDEN_NAME.matcher(name).find()) {
            return null;
        }
        String quote = null;
        JsonNode quoteNode = item.get("textQuote");
        if (quoteNode != null && quoteNode.isTextual()) {
            String candidate = quoteNode.textValue().trim();
            if (!candidate.isEmpty() && length(candidate) <= NAME_MAX && text.indexOf(candidate) >= 0) {
                quote = candidate;
            }
        }
        LinkedHashSet<Long> ids = new LinkedHashSet<>();
        JsonNode idNodes = item.get("ledgerIds");
        if (idNodes != null && idNodes.isArray()) {
            for (JsonNode id : idNodes) {
                if (ids.size() >= MAX_LEDGER_IDS) {
                    break;
                }
                if (id.isIntegralNumber() && id.canConvertToLong() && titles.containsKey(id.longValue())) {
                    ids.add(id.longValue());
                }
            }
        }
        if (quote == null && ids.isEmpty()) {
            return null;
        }
        boolean grounded = quote != null && grounds(name, quote);
        for (Long id : ids) {
            grounded = grounded || grounds(name, titles.get(id));
        }
        return grounded ? new RawPlace(name, quote, List.copyOf(ids)) : null;
    }

    private static boolean grounds(String name, String evidence) {
        if (DiaryPlaceNames.similarName(name, evidence)) {
            return true;
        }
        String a = DiaryPlaceNames.key(name), b = DiaryPlaceNames.key(evidence);
        if (a.isEmpty() || b.isEmpty()) {
            return false;
        }
        String shorter = length(a) <= length(b) ? a : b;
        String longer = shorter == a ? b : a;
        return length(shorter) >= 2 && longer.contains(shorter);
    }

    private static String cleanName(String value) {
        StringBuilder cleaned = new StringBuilder(value.length());
        value.codePoints().forEach(cp -> {
            int type = Character.getType(cp);
            if (type != Character.CONTROL && type != Character.FORMAT) {
                cleaned.appendCodePoint(cp);
            }
        });
        return cleaned.toString().trim();
    }

    private static int length(String value) {
        return value.codePointCount(0, value.length());
    }
}
