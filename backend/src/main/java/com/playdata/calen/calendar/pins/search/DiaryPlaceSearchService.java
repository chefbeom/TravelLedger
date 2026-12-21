package com.playdata.calen.calendar.pins.search;

import com.playdata.calen.calendar.pins.search.KakaoLocalClient.KakaoRejected;
import com.playdata.calen.common.cache.BoundedExpiringCache;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.ServiceUnavailableException;
import com.playdata.calen.recordmap.dto.RecordMapDtos.LocationView;
import com.playdata.calen.recordmap.service.RecordMapLocationSearchService;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.Normalizer;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * Place search for the diary map: Kakao Local when a key is configured, otherwise the existing Nominatim search
 * on an explicit submit. Intentionally has no transaction and no dependency on diary, ledger or record-map write
 * types. Never logs the query, names, coordinates or the key.
 */
@Service
public class DiaryPlaceSearchService {

    private static final Logger log = LoggerFactory.getLogger(DiaryPlaceSearchService.class);
    static final String KAKAO = "KAKAO";
    static final String NOMINATIM = "NOMINATIM";
    private static final int QUERY_MIN = 2;
    private static final int QUERY_MAX = 60;

    private final PlaceSearchProperties properties;
    private final KakaoLocalClient kakao;
    private final RecordMapLocationSearchService nominatim;
    private final PlaceSearchRateLimiter rateLimiter;
    private final MeterRegistry meters;
    private final Clock clock;
    private final Semaphore guard;
    private final BoundedExpiringCache<String, List<PlaceHit>> cache;
    private volatile Instant cooldownUntil = Instant.MIN;

    @Autowired
    public DiaryPlaceSearchService(PlaceSearchProperties properties, KakaoLocalClient kakao,
                                   RecordMapLocationSearchService nominatim, PlaceSearchRateLimiter rateLimiter,
                                   ObjectProvider<MeterRegistry> meters) {
        this(properties, kakao, nominatim, rateLimiter, meters.getIfAvailable(), Clock.systemUTC());
    }

    DiaryPlaceSearchService(PlaceSearchProperties properties, KakaoLocalClient kakao,
                            RecordMapLocationSearchService nominatim, PlaceSearchRateLimiter rateLimiter,
                            MeterRegistry meters, Clock clock) {
        this.properties = properties;
        this.kakao = kakao;
        this.nominatim = nominatim;
        this.rateLimiter = rateLimiter;
        this.meters = meters;
        this.clock = clock;
        this.guard = new Semaphore(Math.max(1, properties.getMaxConcurrent()));
        this.cache = new BoundedExpiringCache<>(Math.max(1, properties.getCacheEntries()));
    }

    public PlaceSearchResponse search(Long owner, String rawQuery, String rawNear, boolean submit) {
        String query = validQuery(rawQuery);
        if (query == null) throw PlaceSearchException.invalid();
        PlaceNear near = parseNear(rawNear);
        String provider = kakaoActive() ? KAKAO : NOMINATIM;
        if (NOMINATIM.equals(provider) && !submit) {
            return new PlaceSearchResponse(NOMINATIM, List.of(), true);
        }
        long started = System.nanoTime();
        int size = properties.maxResults();
        String key = cacheKey(provider, query, near, size);
        List<PlaceHit> cached = cache.get(key);
        if (cached != null) {
            count(provider, cached.isEmpty() ? "empty" : "cached");
            return new PlaceSearchResponse(provider, cached, false);
        }
        try {
            rateLimiter.check(owner);
        } catch (PlaceSearchException e) {
            count(provider, "rate_limited");
            throw e;
        }
        if (!acquire()) {
            count(provider, "busy");
            throw PlaceSearchException.busy();
        }
        Timer.Sample sample = meters == null ? null : Timer.start(meters);
        String outcome = "error";
        try {
            List<PlaceHit> hits = null;
            if (KAKAO.equals(provider)) {
                try {
                    hits = kakao.search(query, near, size);
                } catch (KakaoRejected rejected) {
                    cooldown(rejected.status());
                    outcome = "rejected";
                    if (!submit) {
                        return new PlaceSearchResponse(NOMINATIM, List.of(), true);
                    }
                    provider = NOMINATIM;
                }
            }
            if (hits == null) hits = searchNominatim(query);
            hits = List.copyOf(hits);
            cache.put(cacheKey(provider, query, near, size), hits, properties.getCacheTtl());
            outcome = hits.isEmpty() ? "empty" : "ok";
            return new PlaceSearchResponse(provider, hits, false);
        } catch (PlaceSearchException e) {
            outcome = "error";
            logFailure(provider, e.status().value(), started);
            throw e;
        } catch (RuntimeException e) {
            outcome = "error";
            logFailure(provider, 503, started);
            throw PlaceSearchException.unavailable();
        } finally {
            guard.release();
            count(provider, outcome);
            if (sample != null) sample.stop(Timer.builder("calen.place.search.request").tag("provider", provider).register(meters));
        }
    }

    /**
     * AI path: one list of hits per name, same order. Kakao only (never Nominatim), never a map-center bias, bounded
     * count and time. Any failure yields an empty list for that name.
     */
    public List<List<PlaceHit>> lookupNames(List<String> names) {
        List<List<PlaceHit>> result = new ArrayList<>();
        if (names == null) return result;
        boolean active = kakaoActive();
        long deadline = System.nanoTime() + properties.getAiLookupBudget().toNanos();
        int started = 0;
        int size = Math.max(1, Math.min(15, properties.getAiLookupResults()));
        for (String name : names) {
            List<PlaceHit> hits = List.of();
            String query = validQuery(name);
            if (active && query != null && started < properties.getAiLookupsPerRequest() && System.nanoTime() - deadline < 0) {
                started++;
                try {
                    hits = lookupOne(query, size);
                } catch (KakaoRejected rejected) {
                    cooldown(rejected.status());
                    count(KAKAO, "rejected");
                    active = false;
                } catch (RuntimeException e) {
                    count(KAKAO, "error");
                }
            }
            result.add(hits);
        }
        return result;
    }

    private List<PlaceHit> lookupOne(String query, int size) {
        String key = cacheKey(KAKAO, query, null, size);
        List<PlaceHit> cached = cache.get(key);
        if (cached != null) {
            count(KAKAO, "cached");
            return cached;
        }
        if (!acquire()) {
            count(KAKAO, "busy");
            return List.of();
        }
        try {
            List<PlaceHit> hits = List.copyOf(kakao.search(query, null, size));
            cache.put(key, hits, properties.getCacheTtl());
            count(KAKAO, hits.isEmpty() ? "empty" : "ok");
            return hits;
        } finally {
            guard.release();
        }
    }

    private List<PlaceHit> searchNominatim(String query) {
        List<LocationView> views;
        try {
            views = nominatim.search(query);
        } catch (BadRequestException e) {
            throw PlaceSearchException.invalid();
        } catch (ServiceUnavailableException e) {
            throw PlaceSearchException.unavailable();
        }
        List<PlaceHit> hits = new ArrayList<>();
        for (LocationView view : views == null ? List.<LocationView>of() : views) {
            if (hits.size() >= 10) break;
            String name = PlaceText.clip(view.name(), 60);
            if (name.isEmpty()) continue;
            hits.add(new PlaceHit("OSM:" + PlaceText.sha16(name + "|" + view.latitude() + "|" + view.longitude()),
                    name, PlaceText.clip(view.displayName(), 120), "", view.latitude(), view.longitude()));
        }
        return hits;
    }

    private boolean kakaoActive() {
        return properties.kakaoConfigured() && !Instant.now(clock).isBefore(cooldownUntil);
    }

    private void cooldown(int status) {
        cooldownUntil = Instant.now(clock).plus(properties.getProviderCooldown());
        log.warn("place-search provider=KAKAO rejected status={}", status);
    }

    private boolean acquire() {
        try {
            return guard.tryAcquire(1, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private void logFailure(String provider, int status, long startedNanos) {
        log.warn("place-search failure provider={} status={} elapsedMs={}", provider, status,
                Math.max(0L, (System.nanoTime() - startedNanos) / 1_000_000L));
    }

    private void count(String provider, String outcome) {
        if (meters != null) meters.counter("calen.place.search.requests", "provider", provider, "outcome", outcome).increment();
    }

    private static String cacheKey(String provider, String query, PlaceNear near, int size) {
        String normalized = Normalizer.normalize(query, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        String where = near == null ? "" : near.lat() + "," + near.lng();
        return provider + ":" + PlaceText.sha256Hex(normalized + "|" + where + "|" + size);
    }

    /** Stripped query when it is 2-60 code points without control, bidi or zero-width characters, else null. */
    static String validQuery(String raw) {
        if (raw == null) return null;
        String query = raw.strip();
        int length = PlaceText.length(query);
        if (length < QUERY_MIN || length > QUERY_MAX || PlaceText.forbidden(query)) return null;
        return query;
    }

    /** null/blank: none. Malformed: 400. Rounded to 2 decimals; dropped silently outside the Korea box. */
    static PlaceNear parseNear(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String[] parts = raw.strip().split(",", -1);
        if (parts.length != 2) throw PlaceSearchException.invalid();
        double lat, lng;
        try {
            lat = Double.parseDouble(parts[0].strip());
            lng = Double.parseDouble(parts[1].strip());
        } catch (NumberFormatException e) {
            throw PlaceSearchException.invalid();
        }
        if (!Double.isFinite(lat) || !Double.isFinite(lng)) throw PlaceSearchException.invalid();
        lat = BigDecimal.valueOf(lat).setScale(2, RoundingMode.HALF_UP).doubleValue();
        lng = BigDecimal.valueOf(lng).setScale(2, RoundingMode.HALF_UP).doubleValue();
        if (lat < 32.5 || lat > 39.5 || lng < 123.5 || lng > 132.5) return null;
        return new PlaceNear(lat, lng);
    }
}
