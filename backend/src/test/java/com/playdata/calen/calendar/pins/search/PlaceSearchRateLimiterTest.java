package com.playdata.calen.calendar.pins.search;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.playdata.calen.account.service.RedisStateService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class PlaceSearchRateLimiterTest {

    static final class MutableClock extends Clock {
        Instant now;
        MutableClock(Instant now) { this.now = now; }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    private final PlaceSearchProperties properties = new PlaceSearchProperties();
    // 2024-03-05T03:00:30Z = 12:00:30 KST
    private final MutableClock clock = new MutableClock(Instant.parse("2024-03-05T03:00:30Z"));

    private static void rateLimited(Runnable action, int atLeastSeconds, int atMostSeconds) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(PlaceSearchException.class, e -> {
            assertThat(e.code()).isEqualTo("PLACE_SEARCH_RATE_LIMITED");
            assertThat(e.status().value()).isEqualTo(429);
            assertThat(e.retryAfterSeconds()).isBetween(atLeastSeconds, atMostSeconds);
        });
    }

    @Test void minuteWindowLimitsAndResets() {
        properties.setPerUserPerMinute(3);
        var limiter = new PlaceSearchRateLimiter(properties, clock);
        for (int i = 0; i < 3; i++) limiter.check(1L);
        rateLimited(() -> limiter.check(1L), 25, 35);
        clock.now = clock.now.plusSeconds(31);
        assertThatCode(() -> limiter.check(1L)).doesNotThrowAnyException();
    }

    @Test void dayWindowUsesKstAndResetsAtMidnight() {
        properties.setPerUserPerMinute(1000);
        properties.setPerUserPerDay(5);
        var limiter = new PlaceSearchRateLimiter(properties, clock);
        for (int i = 0; i < 5; i++) { limiter.check(1L); clock.now = clock.now.plusSeconds(61); }
        // 12:05:35 KST: 11h54m25s until midnight
        rateLimited(() -> limiter.check(1L), 42_000, 43_000);
        clock.now = Instant.parse("2024-03-05T15:00:01Z"); // 00:00:01 KST next day
        assertThatCode(() -> limiter.check(1L)).doesNotThrowAnyException();
    }

    @Test void usersAreIndependent() {
        properties.setPerUserPerMinute(1);
        var limiter = new PlaceSearchRateLimiter(properties, clock);
        limiter.check(1L);
        limiter.check(2L);
        rateLimited(() -> limiter.check(1L), 1, 60);
        rateLimited(() -> limiter.check(null), 1, 60);
    }

    @Test void concurrentCallsNeverReportBusy() throws Exception {
        properties.setPerUserPerMinute(1000);
        var limiter = new PlaceSearchRateLimiter(properties);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        try {
            List<Future<?>> futures = new ArrayList<>();
            for (int i = 0; i < 64; i++) futures.add(pool.submit(() -> limiter.check(7L)));
            for (Future<?> future : futures) future.get();
        } finally {
            pool.shutdownNow();
        }
    }

    @Test void redisValueIsUsedWhenPresent() {
        properties.setPerUserPerMinute(3);
        var redis = mock(RedisStateService.class);
        when(redis.increment(anyString(), any(Duration.class))).thenReturn(4L);
        var limiter = new PlaceSearchRateLimiter(properties, clock);
        limiter.setRedisStateService(redis);
        rateLimited(() -> limiter.check(9L), 1, 60);
        var key = ArgumentCaptor.forClass(String.class);
        verify(redis).increment(key.capture(), any(Duration.class));
        assertThat(key.getValue()).startsWith("calen:place-search:rl:1m:9:");
    }

    @Test void fallsBackToLocalCountersWhenRedisIsDown() {
        properties.setPerUserPerMinute(1);
        var redis = mock(RedisStateService.class);
        when(redis.increment(anyString(), any(Duration.class))).thenReturn(-1L);
        var limiter = new PlaceSearchRateLimiter(properties, clock);
        limiter.setRedisStateService(redis);
        limiter.check(3L);
        rateLimited(() -> limiter.check(3L), 1, 60);
    }
}
