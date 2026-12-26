package com.playdata.calen.calendar.assist;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.calendar.assist.DiaryAssistAiClient.ChatSpec;
import com.playdata.calen.calendar.assist.DiaryAssistPromptBuilder.Prompt;
import com.playdata.calen.calendar.assist.DiaryPlaceContextLoader.Context;
import com.playdata.calen.calendar.assist.DiaryPlaceOutputPolicy.RawPlace;
import com.playdata.calen.calendar.assist.DiaryPlacePromptBuilder.PromptLine;
import com.playdata.calen.calendar.assist.DiaryPlaceResolver.Resolution;
import com.playdata.calen.calendar.assist.DiaryPlaceSuggestResponse.Alternative;
import com.playdata.calen.calendar.assist.DiaryPlaceSuggestResponse.Suggestion;
import com.playdata.calen.calendar.assist.DiaryPlaceSuggestionMerger.MergedPlace;
import com.playdata.calen.calendar.pins.search.DiaryPlaceSearchService;
import com.playdata.calen.calendar.pins.search.PlaceHit;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Suggests places the user probably visited. Shares the diary-assist AI connection. Deliberately has no
 * dependency on the diary repository/service or the record-map write use case: suggestions are never saved.
 */
@Service
public class DiaryPlaceSuggestService {

    static final int TEXT_MAX_LENGTH = 16000;
    static final String EMPTY_INPUT_MESSAGE = "일기 본문을 쓰거나 가계부 내역이 있어야 장소를 찾을 수 있습니다.";

    private final DiaryAssistService assist;
    private final DiaryPlaceContextLoader contextLoader;
    private final DiaryPlacePromptBuilder promptBuilder;
    private final DiaryAssistAiClient aiClient;
    private final DiaryPlaceRateLimiter rateLimiter;
    private final DiaryPlaceResolver resolver;
    private final DiaryAssistProperties properties;
    private final ObjectMapper objectMapper;
    private final DiaryPlaceSearchService search;

    public DiaryPlaceSuggestService(
            DiaryAssistService assist,
            DiaryPlaceContextLoader contextLoader,
            DiaryPlacePromptBuilder promptBuilder,
            DiaryAssistAiClient aiClient,
            DiaryPlaceRateLimiter rateLimiter,
            DiaryPlaceResolver resolver,
            DiaryAssistProperties properties,
            ObjectMapper objectMapper,
            DiaryPlaceSearchService search
    ) {
        this.assist = assist;
        this.contextLoader = contextLoader;
        this.promptBuilder = promptBuilder;
        this.aiClient = aiClient;
        this.rateLimiter = rateLimiter;
        this.resolver = resolver;
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.search = search;
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public DiaryPlaceSuggestResponse suggest(Long owner, LocalDate date, DiaryPlaceSuggestRequest request) {
        if (request == null) {
            throw DiaryAssistException.invalid(null, "요청 형식을 확인해 주세요.");
        }
        String text = request.text() == null ? "" : request.text();
        if (text.codePointCount(0, text.length()) > TEXT_MAX_LENGTH) {
            throw DiaryAssistException.invalid("text", "일기 본문은 16,000자까지 보낼 수 있습니다.");
        }
        boolean includeLedger = Boolean.TRUE.equals(request.includeLedger());
        String reason = assist.reason();
        if (DiaryAssistService.DISABLED.equals(reason)) {
            throw DiaryAssistException.disabled();
        }
        if (!DiaryAssistService.READY.equals(reason)) {
            throw DiaryAssistException.notConnected();
        }
        Context context = contextLoader.load(owner, date, includeLedger);
        List<PromptLine> lines = promptBuilder.lines(context.ledger());
        if (text.isBlank() && lines.isEmpty()) {
            throw DiaryAssistException.invalid("text", EMPTY_INPUT_MESSAGE);
        }
        try (DiaryAssistRateLimiter.Admission ignored = rateLimiter.acquire(owner)) {
            Prompt prompt = promptBuilder.build(date, text, context.ledger());
            Map<Long, String> titles = new LinkedHashMap<>();
            lines.forEach(line -> titles.put(line.id(), line.title()));
            List<RawPlace> raw = aiClient.complete(prompt, placeSpec(), content -> DiaryPlaceOutputPolicy.parse(content, text, titles));
            List<MergedPlace> merged = DiaryPlaceSuggestionMerger.merge(raw);
            List<Resolution> resolved = merged.isEmpty() ? List.of() : lookUpUnresolved(merged, resolver.resolve(owner, date, merged, context));
            List<Suggestion> suggestions = new ArrayList<>(merged.size());
            for (int i = 0; i < merged.size(); i++) {
                MergedPlace place = merged.get(i);
                Resolution resolution = resolved.get(i);
                Integer start = null, end = null;
                if (place.textQuote() != null) {
                    int index = text.indexOf(place.textQuote());
                    if (index >= 0) {
                        start = index;
                        end = index + place.textQuote().length();
                    }
                }
                suggestions.add(new Suggestion(place.key(), place.name(), start == null ? null : place.textQuote(), start, end,
                        place.ledgerIds(), resolution.location(), resolution.alternatives()));
            }
            return new DiaryPlaceSuggestResponse(suggestions, lines.size(), promptBuilder.truncated(text));
        }
    }

    /**
     * Places still unknown after the owner's own records get unconfirmed candidates from the place search. Only the
     * suggested place names are sent: no text, quotes, ledger data, date or location. Never fails the request.
     */
    private List<Resolution> lookUpUnresolved(List<MergedPlace> merged, List<Resolution> resolved) {
        List<Integer> unknown = new ArrayList<>();
        for (int i = 0; i < resolved.size(); i++) {
            Resolution resolution = resolved.get(i);
            if (resolution.location() == null && resolution.alternatives().isEmpty()) unknown.add(i);
        }
        if (unknown.isEmpty()) return resolved;
        List<List<PlaceHit>> hits;
        try {
            hits = search.lookupNames(unknown.stream().map(i -> merged.get(i).name()).toList());
        } catch (RuntimeException exception) {
            return resolved;
        }
        List<Resolution> result = new ArrayList<>(resolved);
        for (int n = 0; n < unknown.size() && n < hits.size(); n++) {
            List<PlaceHit> found = hits.get(n);
            if (found == null || found.isEmpty()) continue;
            result.set(unknown.get(n), new Resolution(null, found.stream()
                    .map(hit -> new Alternative(hit.lat(), hit.lng(), hit.name(), hit.address(), null, null, "SEARCH")).toList()));
        }
        return result;
    }

    ChatSpec placeSpec() {
        return new ChatSpec(DiaryAssistAiClient.PLACE_WORKFLOW, "diary_places", DiaryPlaceOutputPolicy.schema(objectMapper),
                properties.getPlaceTemperature(), null, properties.getPlaceMinMaxTokens(), properties.getPlaceMaxMaxTokens());
    }
}
