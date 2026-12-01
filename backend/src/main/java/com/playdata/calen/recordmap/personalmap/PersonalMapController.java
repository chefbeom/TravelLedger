package com.playdata.calen.recordmap.personalmap;

import com.playdata.calen.account.security.AppUserPrincipal;
import jakarta.validation.Valid;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController @RequestMapping("/api/record-map/personal-maps") @RequiredArgsConstructor
public class PersonalMapController {
    private final PersonalMapService service;
    @GetMapping public ResponseEntity<List<PersonalMapService.MapView>> list(@AuthenticationPrincipal AppUserPrincipal user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.list(user.userId()));
    }
    @GetMapping("/{id}") public ResponseEntity<PersonalMapService.MapView> get(@AuthenticationPrincipal AppUserPrincipal user, @PathVariable Long id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.get(user.userId(), id));
    }
    @PostMapping @ResponseStatus(HttpStatus.CREATED) public PersonalMapService.MapView create(@AuthenticationPrincipal AppUserPrincipal user, @Valid @RequestBody PersonalMapService.Create body) {
        return service.create(user.userId(), body);
    }
    @PutMapping("/{id}") public PersonalMapService.MapView update(@AuthenticationPrincipal AppUserPrincipal user, @PathVariable Long id, @Valid @RequestBody PersonalMapService.Update body) {
        return service.update(user.userId(), id, body);
    }
    @DeleteMapping("/{id}") @ResponseStatus(HttpStatus.NO_CONTENT) public void delete(@AuthenticationPrincipal AppUserPrincipal user, @PathVariable Long id, @RequestParam Long expectedRevision) {
        service.delete(user.userId(), id, expectedRevision);
    }
}
