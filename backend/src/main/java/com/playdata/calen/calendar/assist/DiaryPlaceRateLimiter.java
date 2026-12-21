package com.playdata.calen.calendar.assist;

import com.playdata.calen.account.service.RedisStateService;
import java.time.Clock;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Place-suggestion limits: own counters and own in-flight set, so a draft and a place search can run
 * together. The shared AI request queue still protects the provider.
 */
@Component
public class DiaryPlaceRateLimiter {

    private final DiaryAssistRateLimiter delegate;

    @Autowired
    public DiaryPlaceRateLimiter(DiaryAssistProperties properties) {
        this(properties, Clock.systemUTC());
    }

    DiaryPlaceRateLimiter(DiaryAssistProperties properties, Clock clock) {
        this.delegate = new DiaryAssistRateLimiter("calen:diary-places:rl",
                properties::getPlaceShortWindowLimit, properties::getPlaceDailyLimit, properties, clock);
    }

    @Autowired(required = false)
    void setRedisStateService(RedisStateService redisStateService) {
        delegate.setRedisStateService(redisStateService);
    }

    public DiaryAssistRateLimiter.Admission acquire(Long userId) {
        return delegate.acquire(userId);
    }
}
