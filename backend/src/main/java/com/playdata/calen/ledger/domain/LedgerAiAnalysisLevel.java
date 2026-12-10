package com.playdata.calen.ledger.domain;

/** Manual spending-report depth, independent of period and comparison mode. */
public enum LedgerAiAnalysisLevel {
    SUMMARY(3), STANDARD(20), DEEP(8);

    private final int findingLimit;
    LedgerAiAnalysisLevel(int findingLimit) { this.findingLimit = findingLimit; }
    public int findingLimit() { return findingLimit; }
    public static LedgerAiAnalysisLevel of(String value) {
        return value == null ? STANDARD : valueOf(value);
    }
}
