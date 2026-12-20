package com.playdata.calen.calendar;

import com.playdata.calen.account.security.AppUserPrincipal;
import java.time.LocalDate;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.bind.annotation.*;

@RestController @RequestMapping("/api/integrated-calendar/diary") @RequiredArgsConstructor
public class CalendarDiaryController {
    private final CalendarDiaryService diaries;
    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<java.util.Map<String, Object>> malformed(Exception exception) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).cacheControl(CacheControl.noStore())
                .body(java.util.Map.of("status", 400, "message", "요청 형식을 확인해 주세요."));
    }
    @GetMapping("/{date}") public ResponseEntity<CalendarDiaryService.View> get(@AuthenticationPrincipal AppUserPrincipal user, @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(diaries.get(user.userId(), date));
    }
    @GetMapping public ResponseEntity<List<LocalDate>> dates(@AuthenticationPrincipal AppUserPrincipal user, @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from, @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(diaries.dates(user.userId(), from, to));
    }
    @PutMapping("/{date}") public ResponseEntity<CalendarDiaryService.View> put(@AuthenticationPrincipal AppUserPrincipal user, @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date, @RequestBody CalendarDiaryService.Draft draft) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(diaries.put(user.userId(), date, draft));
    }
    @DeleteMapping("/{date}") public ResponseEntity<Void> delete(@AuthenticationPrincipal AppUserPrincipal user, @PathVariable @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date, @RequestParam Long version) {
        diaries.delete(user.userId(), date, version);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
}
