package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.playdata.calen.account.service.RedisStateService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class DiaryAssistRateLimiterTest {

    static final class MutableClock extends Clock {
        Instant now;
        MutableClock(Instant now) { this.now = now; }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    private static DiaryAssistException rejected(Runnable action) {
        try {
            action.run();
        } catch (DiaryAssistException exception) {
            return exception;
        }
        throw new AssertionError("expected rejection");
    }

    @Test
    void allowsFiveThenRejectsSixthWithRetryAfter() {
        // 2024-02-15T01:02:00Z -> 120 seconds into... window start 01:00:00, ends 01:05:00 (180s left)
        var clock = new MutableClock(Instant.parse("2024-02-15T01:02:00Z"));
        var limiter = new DiaryAssistRateLimiter(new DiaryAssistProperties(), clock);
        for (int i = 0; i < 5; i++) {
            limiter.acquire(1L).close();
        }
        DiaryAssistException exception = rejected(() -> limiter.acquire(1L));
        assertThat(exception.code()).isEqualTo("DIARY_ASSIST_RATE_LIMITED");
        assertThat(exception.status().value()).isEqualTo(429);
        assertThat(exception.retryAfterSeconds()).isEqualTo(180);
        limiter.acquire(2L).close();
    }

    @Test
    void resetsAfterWindow() {
        var clock = new MutableClock(Instant.parse("2024-02-15T01:02:00Z"));
        var limiter = new DiaryAssistRateLimiter(new DiaryAssistProperties(), clock);
        for (int i = 0; i < 5; i++) limiter.acquire(1L).close();
        rejected(() -> limiter.acquire(1L));
        clock.now = Instant.parse("2024-02-15T01:05:00Z");
        limiter.acquire(1L).close();
    }

    @Test
    void dailyLimitUsesKstMidnight() {
        var properties = new DiaryAssistProperties();
        properties.setShortWindowLimit(1000);
        var clock = new MutableClock(Instant.parse("2024-02-15T14:59:00Z"));
        var limiter = new DiaryAssistRateLimiter(properties, clock);
        for (int i = 0; i < 50; i++) limiter.acquire(1L).close();
        DiaryAssistException exception = rejected(() -> limiter.acquire(1L));
        assertThat(exception.retryAfterSeconds()).isEqualTo(60);
        clock.now = Instant.parse("2024-02-15T15:00:00Z");
        limiter.acquire(1L).close();
    }

    @Test
    void busyWhileInFlightAndReleasedOnClose() {
        var limiter = new DiaryAssistRateLimiter(new DiaryAssistProperties(), new MutableClock(Instant.parse("2024-02-15T01:02:00Z")));
        var first = limiter.acquire(1L);
        DiaryAssistException busy = rejected(() -> limiter.acquire(1L));
        assertThat(busy.code()).isEqualTo("DIARY_ASSIST_BUSY");
        assertThat(busy.retryAfterSeconds()).isEqualTo(5);
        first.close();
        limiter.acquire(1L).close();
    }

    @Test
    void rejectedRequestReleasesInFlightSlot() {
        var properties = new DiaryAssistProperties();
        properties.setShortWindowLimit(1);
        var limiter = new DiaryAssistRateLimiter(properties, new MutableClock(Instant.parse("2024-02-15T01:02:00Z")));
        limiter.acquire(1L).close();
        assertThat(rejected(() -> limiter.acquire(1L)).code()).isEqualTo("DIARY_ASSIST_RATE_LIMITED");
        assertThat(rejected(() -> limiter.acquire(1L)).code()).isEqualTo("DIARY_ASSIST_RATE_LIMITED");
    }

    @Test
    void fallsBackToLocalWhenRedisReturnsMinusOne() {
        var redis = mock(RedisStateService.class);
        when(redis.increment(anyString(), any(Duration.class))).thenReturn(-1L);
        var limiter = new DiaryAssistRateLimiter(new DiaryAssistProperties(), new MutableClock(Instant.parse("2024-02-15T01:02:00Z")));
        limiter.setRedisStateService(redis);
        for (int i = 0; i < 5; i++) limiter.acquire(1L).close();
        assertThatThrownBy(() -> limiter.acquire(1L)).isInstanceOf(DiaryAssistException.class);
    }

    @Test
    void usesRedisCountersWhenAvailable() {
        var redis = mock(RedisStateService.class);
        when(redis.increment(anyString(), any(Duration.class))).thenReturn(6L);
        var limiter = new DiaryAssistRateLimiter(new DiaryAssistProperties(), new MutableClock(Instant.parse("2024-02-15T01:02:00Z")));
        limiter.setRedisStateService(redis);
        assertThat(rejected(() -> limiter.acquire(1L)).code()).isEqualTo("DIARY_ASSIST_RATE_LIMITED");
    }
}
