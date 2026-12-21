package com.playdata.calen.calendar.pins.search;

import java.time.Duration;
import lombok.Getter;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/** Settings of the diary map place search. The REST API key is server-only and never logged or returned. */
@Component
@ConfigurationProperties(prefix = "app.place-search")
@Getter
@Setter
public class PlaceSearchProperties {
    private String kakaoRestApiKey = "";
    private String kakaoBaseUrl = "https://dapi.kakao.com";
    private Duration connectTimeout = Duration.ofSeconds(2);
    private Duration readTimeout = Duration.ofSeconds(3);
    private Duration cacheTtl = Duration.ofMinutes(10);
    private int cacheEntries = 512;
    private int maxResults = 10;
    private int perUserPerMinute = 40;
    private int perUserPerDay = 400;
    private int maxConcurrent = 8;
    private int aiLookupsPerRequest = 4;
    private int aiLookupResults = 3;
    private Duration aiLookupBudget = Duration.ofSeconds(5);
    private Duration providerCooldown = Duration.ofMinutes(5);

    public boolean kakaoConfigured() {
        return kakaoRestApiKey != null && !kakaoRestApiKey.isBlank();
    }

    public int maxResults() {
        return Math.max(1, Math.min(15, maxResults));
    }
}
