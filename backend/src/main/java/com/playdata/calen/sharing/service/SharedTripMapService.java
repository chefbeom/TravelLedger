package com.playdata.calen.sharing.service;

import com.playdata.calen.common.exception.NotFoundException;
import com.playdata.calen.sharing.domain.RecordShareKind;
import com.playdata.calen.sharing.domain.RecordShareStatus;
import com.playdata.calen.travel.application.port.out.TravelRoutePayloadPort;
import com.playdata.calen.travel.domain.*;
import com.playdata.calen.travel.domain.model.TravelRouteData.Point;
import com.playdata.calen.travel.repository.TravelPlanRepository;
import jakarta.persistence.EntityManager;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Bounded map projection; never resolves the potentially large original GPX files. */
@Service @RequiredArgsConstructor @Transactional(readOnly = true)
public class SharedTripMapService {
    private static final int MAX_TRIPS = 5, MAX_ROUTES = 20, MAX_POINTS = 1000, MAX_RECORDS = 100, MAX_PHOTOS = 100, MAX_ROUTE_CHARS = 65536;
    private final RecordSharingService sharing;
    private final TravelPlanRepository plans;
    private final TravelRoutePayloadPort routePayload;
    private final EntityManager em;

    public record Page(List<Trip> items, int page, int size, boolean hasNext, boolean paginationTruncated) { }
    public record Trip(Long shareId, Long planId, String name, String colorHex, LocalDate startDate, LocalDate endDate,
                       List<Route> routes, List<Place> records, List<Photo> photos,
                       boolean routesTruncated, boolean recordsTruncated, boolean photosTruncated) { }
    public record Route(Long id, String title, LocalDate date, String colorHex, String lineStyle,
                        List<Point> points, boolean pointsTruncated, boolean reducedSnapshot) { }
    public record Place(Long id, String title, String placeName, LocalDate date, BigDecimal latitude, BigDecimal longitude) { }
    public record Photo(Long id, Long recordId, BigDecimal latitude, BigDecimal longitude, String contentUrl) { }

    public Page list(Long userId, int page, int size) {
        int safePage = Math.max(0, Math.min(page, 10000));
        int safeSize = Math.max(1, Math.min(size, MAX_TRIPS));
        var candidates = sharing.list(userId, RecordShareKind.TRAVEL, false, RecordShareStatus.ACCEPTED, safePage, safeSize);
        List<Trip> result = new ArrayList<>();
        for (var candidate : candidates.items()) {
            try {
                var access = sharing.calendarTravelAccess(userId, candidate.id());
                var plan = plans.findByIdAndOwnerId(access.planId(), access.ownerId()).orElseThrow(() -> new NotFoundException("Travel plan not found."));
                result.add(project(candidate.id(), plan));
            } catch (NotFoundException ignored) {
                // A revoked share or transferred/deleted source is not a visible trip.
            }
        }
        boolean more = (long) (safePage + 1) * safeSize < candidates.totalElements();
        return new Page(List.copyOf(result), safePage, safeSize, more && safePage < 10000, more && safePage == 10000);
    }

    private Trip project(Long shareId, TravelPlan plan) {
        @SuppressWarnings("unchecked")
        List<Object[]> routeRows = em.createNativeQuery("select id, title, route_date, line_color_hex, line_style, source_type, substring(route_path_json, 1, 65537) from travel_route_segments where plan_id = :plan order by route_date, id")
                .setParameter("plan", plan.getId()).setMaxResults(MAX_ROUTES + 1).getResultList();
        List<Route> routes = new ArrayList<>();
        for (var row : routeRows.subList(0, Math.min(MAX_ROUTES, routeRows.size()))) {
            String json = (String) row[6];
            boolean cut = json == null || json.length() > MAX_ROUTE_CHARS;
            List<Point> points = List.of();
            if (!cut) {
                try { points = routePayload.decode(json); }
                catch (RuntimeException invalid) { cut = true; }
            }
            if (points.size() > MAX_POINTS) { points = List.copyOf(points.subList(0, MAX_POINTS)); cut = true; }
            LocalDate date = row[2] instanceof java.sql.Date sqlDate ? sqlDate.toLocalDate() : (LocalDate) row[2];
            routes.add(new Route(((Number) row[0]).longValue(), (String) row[1], date, (String) row[3],
                    row[4] == null ? null : row[4].toString(), points, cut, "GPX".equals(String.valueOf(row[5]))));
        }
        var records = em.createQuery("select r from TravelExpenseRecord r where r.plan.id = :plan and r.latitude is not null and r.longitude is not null order by r.expenseDate, r.id", TravelExpenseRecord.class)
                .setParameter("plan", plan.getId()).setMaxResults(MAX_RECORDS + 1).getResultList();
        var photos = em.createQuery("select a from TravelMediaAsset a join fetch a.record r where a.plan.id = :plan and r.plan.id = :plan and a.mediaType = :type and a.gpsLatitude is not null and a.gpsLongitude is not null order by a.id", TravelMediaAsset.class)
                .setParameter("plan", plan.getId()).setParameter("type", TravelMediaType.PHOTO).setMaxResults(MAX_PHOTOS + 1).getResultList();
        return new Trip(shareId, plan.getId(), plan.getName(), plan.getColorHex(), plan.getStartDate(), plan.getEndDate(), List.copyOf(routes),
                records.stream().limit(MAX_RECORDS).map(r -> new Place(r.getId(), r.getTitle(), r.getPlaceName(), r.getExpenseDate(), r.getLatitude(), r.getLongitude())).toList(),
                photos.stream().limit(MAX_PHOTOS).map(a -> new Photo(a.getId(), a.getRecord().getId(), a.getGpsLatitude(), a.getGpsLongitude(),
                        "/api/travel/record-shares/" + shareId + "/media/" + a.getId() + "/content")).toList(),
                routeRows.size() > MAX_ROUTES, records.size() > MAX_RECORDS, photos.size() > MAX_PHOTOS);
    }
}
