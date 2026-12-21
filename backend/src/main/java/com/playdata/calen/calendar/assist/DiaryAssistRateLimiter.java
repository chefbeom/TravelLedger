package com.playdata.calen.calendar.assist;

import com.playdata.calen.account.service.RedisStateService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.IntSupplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * One in-flight request per user plus a short fixed window and a KST daily window.
 * Counters live in Redis when available and fall back to local memory otherwise.
 */
@Component
public class DiaryAssistRateLimiter {

    private static final ZoneId KST = ZoneId.of("Asia/Seoul");
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("yyyyMMdd");
    private static final Duration SHORT_TTL_MARGIN = Duration.ofMinutes(1);
    private static final Duration DAILY_TTL = Duration.ofHours(25);

    /** Releases the user's in-flight slot; never throws. */
    public interface Admission extends AutoCloseable {
        @Override
        void close();
    }

    private record LocalWindow(long expiresAtEpochSecond, AtomicInteger count) {}

    private final String keyPrefix;
    private final IntSupplier shortLimit;
    private final IntSupplier dailyLimit;
    private final DiaryAssistProperties properties;
    private final Clock clock;
    private final Set<Long> inFlight = ConcurrentHashMap.newKeySet();
    private final Map<String, LocalWindow> localWindows = new ConcurrentHashMap<>();
    private RedisStateService redisStateService;

    @Autowired
    public DiaryAssistRateLimiter(DiaryAssistProperties properties) {
        this(properties, Clock.systemUTC());
    }

    DiaryAssistRateLimiter(DiaryAssistProperties properties, Clock clock) {
        this("calen:diary-assist:rl", properties::getShortWindowLimit, properties::getDailyLimit, properties, clock);
    }

    /** Separate counters and in-flight set for another workflow that shares the same window lengths. */
    DiaryAssistRateLimiter(String keyPrefix, IntSupplier shortLimit, IntSupplier dailyLimit, DiaryAssistProperties properties, Clock clock) {
        this.keyPrefix = keyPrefix;
        this.shortLimit = shortLimit;
        this.dailyLimit = dailyLimit;
        this.properties = properties;
        this.clock = clock;
    }

    @Autowired(required = false)
    void setRedisStateService(RedisStateService redisStateService) {
        this.redisStateService = redisStateService;
    }

    public Admission acquire(Long userId) {
        if (userId == null) {
            throw DiaryAssistException.rateLimited(60);
        }
        if (!inFlight.add(userId)) {
            throw DiaryAssistException.busy();
        }
        try {
            Instant now = Instant.now(clock);
            long nowSecond = now.getEpochSecond();
            pruneLocal(nowSecond);

            long windowSeconds = Math.max(1L, properties.getShortWindow().toSeconds());
            long windowIndex = nowSecond / windowSeconds;
            long shortEnd = (windowIndex + 1) * windowSeconds;
            long shortCount = increment(keyPrefix + ":5m:" + userId + ":" + windowIndex,
                    properties.getShortWindow().plus(SHORT_TTL_MARGIN), shortEnd);
            if (shortCount > shortLimit.getAsInt()) {
                throw DiaryAssistException.rateLimited(remaining(shortEnd, nowSecond));
            }

            LocalDate kstDate = now.atZone(KST).toLocalDate();
            long dayEnd = kstDate.plusDays(1).atStartOfDay(KST).toEpochSecond();
            long dayCount = increment(keyPrefix + ":day:" + userId + ":" + DAY.format(kstDate), DAILY_TTL, dayEnd);
            if (dayCount > dailyLimit.getAsInt()) {
                throw DiaryAssistException.rateLimited(remaining(dayEnd, nowSecond));
            }
        } catch (RuntimeException exception) {
            inFlight.remove(userId);
            throw exception;
        }
        return () -> inFlight.remove(userId);
    }

    private long increment(String key, Duration ttl, long windowEndEpochSecond) {
        if (redisStateService != null) {
            long value = redisStateService.increment(key, ttl);
            if (value >= 0L) {
                return value;
            }
        }
        long expiry = windowEndEpochSecond;
        return localWindows.computeIfAbsent(key, ignored -> new LocalWindow(expiry, new AtomicInteger())).count().incrementAndGet();
    }

    private void pruneLocal(long nowSecond) {
        localWindows.entrySet().removeIf(entry -> entry.getValue().expiresAtEpochSecond() <= nowSecond);
    }

    private static int remaining(long endEpochSecond, long nowSecond) {
        return (int) Math.max(1L, endEpochSecond - nowSecond);
    }
}
