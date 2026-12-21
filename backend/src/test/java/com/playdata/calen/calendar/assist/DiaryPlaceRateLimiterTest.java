package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;

class DiaryPlaceRateLimiterTest {
    static final class MutableClock extends Clock {
        Instant now;
        MutableClock(Instant now) { this.now = now; }
        @Override public ZoneId getZone() { return ZoneOffset.UTC; }
        @Override public Clock withZone(ZoneId zone) { return this; }
        @Override public Instant instant() { return now; }
    }

    private static DiaryAssistException rejected(Runnable action) {
        try { action.run(); } catch (DiaryAssistException exception) { return exception; }
        throw new AssertionError("expected rejection");
    }

    @Test void allowsTenPerWindowThenRejects() {
        var clock = new MutableClock(Instant.parse("2024-02-15T01:02:00Z"));
        var limiter = new DiaryPlaceRateLimiter(new DiaryAssistProperties(), clock);
        for (int i = 0; i < 10; i++) limiter.acquire(1L).close();
        var exception = rejected(() -> limiter.acquire(1L));
        assertThat(exception.code()).isEqualTo("DIARY_ASSIST_RATE_LIMITED");
        assertThat(exception.retryAfterSeconds()).isEqualTo(180);
        limiter.acquire(2L).close();
        clock.now = Instant.parse("2024-02-15T01:05:00Z");
        limiter.acquire(1L).close();
    }

    @Test void dailyLimitIsSixty() {
        var clock = new MutableClock(Instant.parse("2024-02-15T01:00:00Z"));
        var limiter = new DiaryPlaceRateLimiter(new DiaryAssistProperties(), clock);
        for (int i = 0; i < 60; i++) {
            clock.now = Instant.parse("2024-02-15T01:00:00Z").plusSeconds(300L * i);
            limiter.acquire(1L).close();
        }
        clock.now = Instant.parse("2024-02-15T01:00:00Z").plusSeconds(300L * 60);
        assertThat(rejected(() -> limiter.acquire(1L)).code()).isEqualTo("DIARY_ASSIST_RATE_LIMITED");
    }

    @Test void independentFromDiaryAssistLimitsAndInFlight() {
        var clock = new MutableClock(Instant.parse("2024-02-15T01:02:00Z"));
        var properties = new DiaryAssistProperties();
        var assistLimiter = new DiaryAssistRateLimiter(properties, clock);
        var placeLimiter = new DiaryPlaceRateLimiter(properties, clock);
        for (int i = 0; i < 5; i++) assistLimiter.acquire(1L).close();
        assertThat(rejected(() -> assistLimiter.acquire(1L)).code()).isEqualTo("DIARY_ASSIST_RATE_LIMITED");
        placeLimiter.acquire(1L).close();
        // in-flight sets are separate: a draft in progress does not block a place search and vice versa
        try (var draft = assistLimiter.acquire(3L); var places = placeLimiter.acquire(3L)) {
            assertThat(rejected(() -> placeLimiter.acquire(3L)).code()).isEqualTo("DIARY_ASSIST_BUSY");
            assertThat(rejected(() -> assistLimiter.acquire(3L)).code()).isEqualTo("DIARY_ASSIST_BUSY");
        }
        placeLimiter.acquire(3L).close();
    }
}
