package com.playdata.calen.calendar.assist;

import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.common.exception.TooManyRequestsException;
import java.time.LocalDate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@RequestMapping("/api/integrated-calendar/diary")
public class DiaryAssistController {

    private static final Logger log = LoggerFactory.getLogger(DiaryAssistController.class);

    /** Stable error shape; {@code field} and {@code retryAfterSeconds} are null when not applicable. */
    public record ErrorBody(int status, String code, String message, Integer retryAfterSeconds, String field) {}

    private final DiaryAssistService assist;

    public DiaryAssistController(DiaryAssistService assist) {
        this.assist = assist;
    }

    @GetMapping("/assist/status")
    public ResponseEntity<DiaryAssistStatusResponse> status(@AuthenticationPrincipal AppUserPrincipal user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(assist.status(user.isAdmin()));
    }

    @PostMapping("/{date}/assist")
    public ResponseEntity<DiaryAssistResponse> generate(
            @AuthenticationPrincipal AppUserPrincipal user,
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestBody DiaryAssistRequest request
    ) {
        long started = System.nanoTime();
        try {
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(assist.generate(user.userId(), date, request));
        } catch (DiaryAssistException exception) {
            logFailure(exception.code(), exception.status().value(), started);
            throw exception;
        } catch (TooManyRequestsException exception) {
            DiaryAssistException mapped = DiaryAssistException.queueFull(exception.getRetryAfterSeconds());
            logFailure(mapped.code(), mapped.status().value(), started);
            throw mapped;
        }
    }

    @ExceptionHandler(DiaryAssistException.class)
    public ResponseEntity<ErrorBody> failed(DiaryAssistException exception) {
        return respond(exception.status(), new ErrorBody(exception.status().value(), exception.code(),
                exception.getMessage(), exception.retryAfterSeconds(), exception.field()));
    }

    @ExceptionHandler(TooManyRequestsException.class)
    public ResponseEntity<ErrorBody> queueFull(TooManyRequestsException exception) {
        return failed(DiaryAssistException.queueFull(exception.getRetryAfterSeconds()));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<ErrorBody> malformed(Exception exception) {
        return failed(DiaryAssistException.invalid(null, "요청 형식을 확인해 주세요."));
    }

    private ResponseEntity<ErrorBody> respond(HttpStatus status, ErrorBody body) {
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(status).cacheControl(CacheControl.noStore());
        if (body.retryAfterSeconds() != null && (status == HttpStatus.TOO_MANY_REQUESTS || status == HttpStatus.SERVICE_UNAVAILABLE)) {
            builder.header(HttpHeaders.RETRY_AFTER, Integer.toString(body.retryAfterSeconds()));
        }
        return builder.body(body);
    }

    private static void logFailure(String code, int status, long startedNanos) {
        log.warn("diary-assist failure code={} status={} elapsedMs={}", code, status,
                Math.max(0L, (System.nanoTime() - startedNanos) / 1_000_000L));
    }
}
