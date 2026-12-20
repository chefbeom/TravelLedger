package com.playdata.calen.account.dto;

public record AdminAiProbeRequest(
        String presetKey,
        String provider,
        String baseUrl,
        String modelsPath,
        String apiKey,
        Boolean enforceProviderUrlAllowlist,
        String allowedProviderHosts
) {
}
