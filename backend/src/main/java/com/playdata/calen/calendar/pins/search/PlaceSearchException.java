package com.playdata.calen.calendar.pins.search;

import org.springframework.http.HttpStatus;

public class PlaceSearchException extends RuntimeException {
    private final String code;
    private final HttpStatus status;
    private final Integer retryAfterSeconds;

    private PlaceSearchException(String code, HttpStatus status, String message, Integer retryAfterSeconds) {
        super(message, null, false, false);
        this.code = code;
        this.status = status;
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public static PlaceSearchException invalid() {
        return new PlaceSearchException("PLACE_SEARCH_INVALID", HttpStatus.BAD_REQUEST, "검색어를 2~60자로 입력해 주세요.", null);
    }

    public static PlaceSearchException rateLimited(int seconds) {
        return new PlaceSearchException("PLACE_SEARCH_RATE_LIMITED", HttpStatus.TOO_MANY_REQUESTS,
                "장소 검색이 너무 잦습니다. 잠시 후 다시 시도해 주세요.", Math.max(1, seconds));
    }

    public static PlaceSearchException unavailable() {
        return new PlaceSearchException("PLACE_SEARCH_UNAVAILABLE", HttpStatus.SERVICE_UNAVAILABLE,
                "장소 검색 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.", null);
    }

    public static PlaceSearchException busy() {
        return new PlaceSearchException("PLACE_SEARCH_BUSY", HttpStatus.SERVICE_UNAVAILABLE,
                "장소 검색이 몰려 있습니다. 잠시 후 다시 시도해 주세요.", null);
    }

    public String code() { return code; }
    public HttpStatus status() { return status; }
    public Integer retryAfterSeconds() { return retryAfterSeconds; }
}
