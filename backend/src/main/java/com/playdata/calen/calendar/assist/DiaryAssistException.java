package com.playdata.calen.calendar.assist;

import org.springframework.http.HttpStatus;

public class DiaryAssistException extends RuntimeException {
    private final HttpStatus status;
    private final String code;
    private final Integer retryAfterSeconds;
    private final String field;

    private DiaryAssistException(HttpStatus status, String code, String message, Integer retryAfterSeconds, String field) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
        this.field = field;
    }

    public HttpStatus status() { return status; }
    public String code() { return code; }
    public Integer retryAfterSeconds() { return retryAfterSeconds; }
    public String field() { return field; }

    public static DiaryAssistException invalid(String field, String message) {
        return new DiaryAssistException(HttpStatus.BAD_REQUEST, "DIARY_ASSIST_INVALID", message, null, field);
    }

    public static DiaryAssistException disabled() {
        return new DiaryAssistException(HttpStatus.SERVICE_UNAVAILABLE, "DIARY_ASSIST_DISABLED", "관리자가 일기 AI 도움을 꺼 두었습니다.", null, null);
    }

    public static DiaryAssistException notConnected() {
        return new DiaryAssistException(HttpStatus.SERVICE_UNAVAILABLE, "DIARY_ASSIST_NOT_CONNECTED", "일기 AI 도움에 연결된 AI 서버가 없습니다.", null, null);
    }

    /** The base connection is ready but the one this tone needs is not. */
    public static DiaryAssistException toneUnavailable() {
        return new DiaryAssistException(HttpStatus.SERVICE_UNAVAILABLE, "DIARY_ASSIST_NOT_CONNECTED", "고른 분위기는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.", null, "tone");
    }

    public static DiaryAssistException rateLimited(int retryAfterSeconds) {
        return new DiaryAssistException(HttpStatus.TOO_MANY_REQUESTS, "DIARY_ASSIST_RATE_LIMITED", "요청이 많습니다. 잠시 후 다시 시도해 주세요.", retryAfterSeconds, null);
    }

    public static DiaryAssistException busy() {
        return new DiaryAssistException(HttpStatus.TOO_MANY_REQUESTS, "DIARY_ASSIST_BUSY", "이미 초안을 만드는 중입니다.", 5, null);
    }

    public static DiaryAssistException queueFull(Integer retryAfterSeconds) {
        return new DiaryAssistException(HttpStatus.TOO_MANY_REQUESTS, "DIARY_ASSIST_QUEUE_FULL", "AI 서버가 바쁩니다. 잠시 후 다시 시도해 주세요.", retryAfterSeconds, null);
    }

    public static DiaryAssistException timeout() {
        return new DiaryAssistException(HttpStatus.GATEWAY_TIMEOUT, "DIARY_ASSIST_TIMEOUT", "AI 응답이 너무 오래 걸려 중단했습니다.", null, null);
    }

    public static DiaryAssistException unreachable() {
        return new DiaryAssistException(HttpStatus.BAD_GATEWAY, "DIARY_ASSIST_PROVIDER_UNREACHABLE", "AI 서버에 연결하지 못했습니다.", null, null);
    }

    public static DiaryAssistException providerError() {
        return new DiaryAssistException(HttpStatus.BAD_GATEWAY, "DIARY_ASSIST_PROVIDER_ERROR", "AI 서버가 요청을 처리하지 못했습니다.", null, null);
    }

    public static DiaryAssistException badOutput() {
        return new DiaryAssistException(HttpStatus.BAD_GATEWAY, "DIARY_ASSIST_BAD_OUTPUT", "AI가 사용할 수 없는 결과를 보냈습니다. 다시 만들어 주세요.", null, null);
    }
}
