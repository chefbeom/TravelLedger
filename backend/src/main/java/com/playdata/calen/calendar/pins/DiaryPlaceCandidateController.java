package com.playdata.calen.calendar.pins;

import com.playdata.calen.account.security.AppUserPrincipal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestController
@RequestMapping("/api/integrated-calendar/diary")
public class DiaryPlaceCandidateController {
    private final DiaryPlaceCandidateService candidates;

    public DiaryPlaceCandidateController(DiaryPlaceCandidateService candidates) {
        this.candidates = candidates;
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<Map<String, Object>> malformed(Exception exception) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).cacheControl(CacheControl.noStore())
                .body(Map.of("status", 400, "message", "요청 형식을 확인해 주세요."));
    }

    @GetMapping("/{date}/places/candidates")
    public ResponseEntity<List<DiaryPlaceCandidate>> list(@AuthenticationPrincipal AppUserPrincipal user,
            @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(candidates.candidates(user.userId(), date));
    }
}
