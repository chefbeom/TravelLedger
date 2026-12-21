package com.playdata.calen.calendar.pins.search;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.playdata.calen.account.security.AppUserPrincipal;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@RequestMapping("/api/integrated-calendar/diary")
public class DiaryPlaceSearchController {

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ErrorBody(int status, String code, String message, Integer retryAfterSeconds) {}

    private final DiaryPlaceSearchService search;

    public DiaryPlaceSearchController(DiaryPlaceSearchService search) {
        this.search = search;
    }

    @GetMapping("/places/search")
    public ResponseEntity<PlaceSearchResponse> search(
            @AuthenticationPrincipal AppUserPrincipal user,
            @RequestParam("q") String q,
            @RequestParam(value = "near", required = false) String near,
            @RequestParam(value = "submit", required = false, defaultValue = "false") boolean submit
    ) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(search.search(user.userId(), q, near, submit));
    }

    @ExceptionHandler(PlaceSearchException.class)
    public ResponseEntity<ErrorBody> failed(PlaceSearchException exception) {
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(exception.status()).cacheControl(CacheControl.noStore());
        if (exception.status() == HttpStatus.TOO_MANY_REQUESTS && exception.retryAfterSeconds() != null) {
            builder.header(HttpHeaders.RETRY_AFTER, Integer.toString(exception.retryAfterSeconds()));
        }
        return builder.body(new ErrorBody(exception.status().value(), exception.code(), exception.getMessage(), exception.retryAfterSeconds()));
    }

    @ExceptionHandler({MissingServletRequestParameterException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<ErrorBody> malformed(Exception exception) {
        return failed(PlaceSearchException.invalid());
    }
}
