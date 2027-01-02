package com.playdata.calen.ledger.dto;

/** {@code available} is false when this server has no usable image AI, so the screen can say so before a photo is taken. */
public record LedgerImageAnalysisSettingsResponse(int maxConcurrent, int minAllowed, int maxAllowed, boolean available) {
}
