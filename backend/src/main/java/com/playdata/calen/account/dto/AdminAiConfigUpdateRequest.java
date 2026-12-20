package com.playdata.calen.account.dto;

import java.util.List;
import java.util.Map;

/** One atomic save of shared settings, the server list and the per-feature connections. */
public record AdminAiConfigUpdateRequest(
        Shared shared,
        List<Server> servers,
        Map<String, Feature> features
) {
    public record Shared(
            Boolean enabled,
            Boolean enforceProviderUrlAllowlist,
            String allowedProviderHosts,
            Long connectTimeoutSeconds,
            Long readTimeoutSeconds
    ) {}

    public record Server(
            String presetKey,
            String title,
            String provider,
            String model,
            String baseUrl,
            String chatPath,
            String modelsPath,
            Double temperature,
            Integer maxTokens,
            String apiKey,
            Boolean clearApiKey
    ) {}

    /** source is SERVER, KEEP or NONE. */
    public record Feature(String source, String serverKey, String model, Boolean enabled) {}
}
