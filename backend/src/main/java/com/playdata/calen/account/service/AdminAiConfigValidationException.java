package com.playdata.calen.account.service;

import com.playdata.calen.common.exception.BadRequestException;
import java.util.LinkedHashMap;
import java.util.Map;

/** Field-keyed validation failure of the atomic AI config save; nothing was written. */
public class AdminAiConfigValidationException extends BadRequestException {

    private final Map<String, String> fieldErrors;

    public AdminAiConfigValidationException(Map<String, String> fieldErrors) {
        super("입력 값을 확인해 주세요.");
        this.fieldErrors = java.util.Collections.unmodifiableMap(new LinkedHashMap<>(fieldErrors));
    }

    public Map<String, String> fieldErrors() {
        return fieldErrors;
    }
}
