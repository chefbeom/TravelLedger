package com.playdata.calen.calendar.assist;

import java.time.Duration;
import lombok.Getter;
import lombok.Setter;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/** Defaults only; deliberately has no application.yml placeholders (env-sync contract). */
@Component
@ConfigurationProperties(prefix = "app.calendar.diary-assist")
@Getter
@Setter
public class DiaryAssistProperties {
    /** Effective read timeout is min(app.ledger.ai.read-timeout, this value). */
    private Duration readTimeout = Duration.ofSeconds(75);
    private double temperature = 0.6;
    private double topP = 0.9;
    private int minMaxTokens = 1024;
    private int maxMaxTokens = 1200;
    private int shortWindowLimit = 5;
    private Duration shortWindow = Duration.ofMinutes(5);
    private int dailyLimit = 50;
    /** AI place suggestions: separate counters from drafts, same connection and queue. */
    private int placeShortWindowLimit = 10;
    private int placeDailyLimit = 60;
    private double placeTemperature = 0.1;
    private int placeMinMaxTokens = 512;
    private int placeMaxMaxTokens = 1536;
    private int placeMaxTextLength = 6000;
    private int placeMaxLedgerItems = 40;
}
