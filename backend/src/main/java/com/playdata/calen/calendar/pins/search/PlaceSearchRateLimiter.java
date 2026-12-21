package com.playdata.calen.calendar.pins.search;

import com.playdata.calen.account.service.RedisStateService;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Per-user fixed windows (one minute, KST day). Deliberately no in-flight lock: type-ahead aborts must not
 * produce "busy". Counters live in Redis when available, local memory otherwise.
 */
@Component
public class PlaceSearchRateLimiter {

    private static final ZoneId KST = ZoneId.of("Asia/Seoul");
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("yyyyMMdd");
    private static final Duration MINUTE_TTL = Duration.ofMinutes(2);
    private static final Duration DAY_TTL = Duration.ofHours(25);

    private record LocalWindow(long expiresAtEpochSecond, AtomicInteger count) {}

    private final PlaceSearchProperties properties;
    private final Clock clock;
    private final Map<String, LocalWindow> localWindows = new ConcurrentHashMap<>();
    private RedisStateService redisStateService;

    @Autowired
    public PlaceSearchRateLimiter(PlaceSearchProperties properties) {
        this(properties, Clock.systemUTC());
    }

    PlaceSearchRateLimiter(PlaceSearchProperties properties, Clock clock) {
        this.properties = properties;
        this.clock = clock;
    }

    @Autowired(required = false)
    void setRedisStateService(RedisStateService redisStateService) {
        this.redisStateService = redisStateService;
    }

    public void check(Long userId) {
        if (userId == null) throw PlaceSearchException.rateLimited(60);
        long now = clock.instant().getEpochSecond();
        localWindows.entrySet().removeIf(entry -> entry.getValue().expiresAtEpochSecond() <= now);

        long minute = now / 60;
        long minuteEnd = (minute + 1) * 60;
        long minuteCount = increment("calen:place-search:rl:1m:" + userId + ":" + minute, MINUTE_TTL, minuteEnd);
        if (minuteCount > properties.getPerUserPerMinute()) {
            throw PlaceSearchException.rateLimited(remaining(minuteEnd, now));
        }
        LocalDate kstDate = clock.instant().atZone(KST).toLocalDate();
        long dayEnd = kstDate.plusDays(1).atStartOfDay(KST).toEpochSecond();
        long dayCount = increment("calen:place-search:rl:day:" + userId + ":" + DAY.format(kstDate), DAY_TTL, dayEnd);
        if (dayCount > properties.getPerUserPerDay()) {
            throw PlaceSearchException.rateLimited(remaining(dayEnd, now));
        }
    }

    private long increment(String key, Duration ttl, long windowEndEpochSecond) {
        if (redisStateService != null) {
            long value = redisStateService.increment(key, ttl);
            if (value >= 0L) return value;
        }
        return localWindows.computeIfAbsent(key, ignored -> new LocalWindow(windowEndEpochSecond, new AtomicInteger()))
                .count().incrementAndGet();
    }

    private static int remaining(long endEpochSecond, long nowSecond) {
        return (int) Math.max(1L, endEpochSecond - nowSecond);
    }
}
