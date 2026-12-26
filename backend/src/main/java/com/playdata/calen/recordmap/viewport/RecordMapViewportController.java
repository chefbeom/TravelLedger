package com.playdata.calen.recordmap.viewport;

import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.recordmap.adapter.support.RecordMapReadMapper;
import com.playdata.calen.recordmap.application.port.in.ReadRecordMapUseCase;
import com.playdata.calen.recordmap.domain.model.RecordMapReadData.Filter;
import com.playdata.calen.recordmap.domain.model.ViewportBounds;
import com.playdata.calen.recordmap.dto.RecordMapDtos.Overview;
import java.time.LocalDate;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/record-map")
@RequiredArgsConstructor
public class RecordMapViewportController {
    private final ReadRecordMapUseCase reads;

    @GetMapping("/viewport")
    public ResponseEntity<Overview> viewport(@AuthenticationPrincipal AppUserPrincipal user,
            @RequestParam(required = false) String south, @RequestParam(required = false) String west,
            @RequestParam(required = false) String north, @RequestParam(required = false) String east,
            @RequestParam(required = false) Long collectionId, @RequestParam(defaultValue = "ALL") String state,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "100") int size) {
        var bounds = new ViewportBounds(coordinate(south), coordinate(west), coordinate(north), coordinate(east));
        var filter = new Filter(state, from, to, page, q, size, false, bounds);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(RecordMapReadMapper.response(reads.owned(user.userId(), collectionId, filter), null));
    }

    private static double coordinate(String value) {
        try {
            if (value == null || value.isBlank()) throw new NumberFormatException();
            return Double.parseDouble(value);
        } catch (NumberFormatException ex) {
            throw new BadRequestException("지도 범위를 확인해 주세요.");
        }
    }
}
