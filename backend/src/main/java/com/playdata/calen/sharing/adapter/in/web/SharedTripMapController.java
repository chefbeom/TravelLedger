package com.playdata.calen.sharing.adapter.in.web;

import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.sharing.service.SharedTripMapService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/record-map/home/shared-trips")
@RequiredArgsConstructor
public class SharedTripMapController {
    private final SharedTripMapService service;

    @GetMapping
    public ResponseEntity<SharedTripMapService.Page> list(@AuthenticationPrincipal AppUserPrincipal user,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "5") int size) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore().cachePrivate())
                .body(service.list(user.userId(), page, size));
    }
}
