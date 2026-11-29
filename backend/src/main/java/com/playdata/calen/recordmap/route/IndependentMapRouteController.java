package com.playdata.calen.recordmap.route;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.NotFoundException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/record-map/routes")
@RequiredArgsConstructor
public class IndependentMapRouteController {
    private final IndependentMapRouteRepository routes;
    private final AppUserRepository users;
    private final ObjectMapper json;

    public record Point(@NotNull @DecimalMin("-90") @DecimalMax("90") @Digits(integer = 3, fraction = 7) BigDecimal latitude,
                        @NotNull @DecimalMin("-180") @DecimalMax("180") @Digits(integer = 3, fraction = 7) BigDecimal longitude) {}
    public record Request(@NotBlank @Size(max = 120) String title, LocalDate recordDate,
                          @NotNull @Pattern(regexp = "^#[0-9a-fA-F]{6}$") String lineColor,
                          @Size(max = 500) String memo,
                          @NotNull @Size(min = 2, max = 1000) List<@NotNull @Valid Point> points) {}
    public record Response(Long id, String title, LocalDate recordDate, String lineColor, String memo,
                           List<Point> points, LocalDateTime createdAt, LocalDateTime updatedAt) {}

    @GetMapping @Transactional(readOnly = true)
    public List<Response> list(@AuthenticationPrincipal AppUserPrincipal user) {
        return routes.findAllByOwnerIdOrderByIdDesc(user.userId()).stream().map(this::response).toList();
    }

    @GetMapping("/{id}") @Transactional(readOnly = true)
    public Response get(@AuthenticationPrincipal AppUserPrincipal user, @PathVariable Long id) {
        return response(find(user.userId(), id));
    }

    @PostMapping @ResponseStatus(HttpStatus.CREATED) @Transactional
    public Response create(@AuthenticationPrincipal AppUserPrincipal user, @Valid @RequestBody Request request) {
        AppUser owner = lockActive(user.userId());
        if (routes.countByOwnerId(user.userId()) >= 500) throw new BadRequestException("경로는 최대 500개까지 저장할 수 있습니다.");
        IndependentMapRoute route = new IndependentMapRoute();
        route.setOwner(owner);
        apply(route, request);
        return response(routes.saveAndFlush(route));
    }

    @PutMapping("/{id}") @Transactional
    public Response update(@AuthenticationPrincipal AppUserPrincipal user, @PathVariable Long id, @Valid @RequestBody Request request) {
        lockActive(user.userId());
        IndependentMapRoute route = find(user.userId(), id);
        apply(route, request);
        routes.flush();
        return response(route);
    }

    @DeleteMapping("/{id}") @ResponseStatus(HttpStatus.NO_CONTENT) @Transactional
    public void delete(@AuthenticationPrincipal AppUserPrincipal user, @PathVariable Long id) {
        lockActive(user.userId());
        routes.delete(find(user.userId(), id));
    }

    private AppUser lockActive(Long id) {
        return users.findActiveForPreferenceUpdate(id).orElseThrow(() -> new NotFoundException("사용자 계정을 찾을 수 없습니다."));
    }
    private IndependentMapRoute find(Long ownerId, Long id) {
        return routes.findByIdAndOwnerId(id, ownerId).orElseThrow(() -> new NotFoundException("경로를 찾을 수 없습니다."));
    }
    private void apply(IndependentMapRoute route, Request request) {
        try {
            String points = json.writeValueAsString(request.points());
            route.setTitle(request.title().trim());
            route.setRecordDate(request.recordDate());
            route.setLineColor(request.lineColor().toUpperCase(java.util.Locale.ROOT));
            route.setMemo(request.memo());
            route.setPointsJson(points);
        } catch (JsonProcessingException e) { throw new IllegalStateException("경로 좌표를 저장할 수 없습니다.", e); }
    }
    private Response response(IndependentMapRoute route) {
        try {
            List<Point> points = json.readValue(route.getPointsJson(), new TypeReference<List<Point>>() {});
            return new Response(route.getId(), route.getTitle(), route.getRecordDate(), route.getLineColor(), route.getMemo(), points, route.getCreatedAt(), route.getUpdatedAt());
        } catch (JsonProcessingException e) { throw new IllegalStateException("경로 좌표를 읽을 수 없습니다.", e); }
    }
}
