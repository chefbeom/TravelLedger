package com.playdata.calen.recordmap.personalmap;

import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.NotFoundException;
import com.playdata.calen.common.exception.PreferenceConflictException;
import com.playdata.calen.recordmap.domain.PlaceCollection;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.route.IndependentMapRoute;
import com.playdata.calen.travel.domain.TravelPlan;
import jakarta.persistence.EntityManager;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service @RequiredArgsConstructor
public class PersonalMapService {
    private static final int MAX_MAPS = 100;
    private final PersonalMapRepository maps;
    private final AppUserRepository users;
    private final EntityManager entities;

    public record LayerInput(@NotNull PersonalMapLayer.Type type, @NotNull @Positive Long sourceId, @NotNull Boolean visible) {}
    public record Create(@NotBlank @Size(max = 100) String name, @Size(max = 500) List<@NotNull @Valid LayerInput> layers) {}
    public record Update(@NotBlank @Size(max = 100) String name, @NotNull @PositiveOrZero Long expectedRevision,
                         @NotNull @Size(max = 500) List<@NotNull @Valid LayerInput> layers) {}
    public record LayerView(PersonalMapLayer.Type type, Long sourceId, boolean visible, String label) {}
    public record MapView(Long id, String name, long revision, List<LayerView> layers) {}

    @Transactional(readOnly = true)
    public List<MapView> list(Long ownerId) {
        requireActive(ownerId);
        return views(maps.findAllByOwnerIdOrderByIdAsc(ownerId), ownerId);
    }
    @Transactional(readOnly = true)
    public MapView get(Long ownerId, Long id) { requireActive(ownerId); return views(List.of(find(ownerId, id)), ownerId).get(0); }
    @Transactional
    public MapView create(Long ownerId, Create request) {
        var owner = users.findActiveForPreferenceUpdate(ownerId).orElseThrow(PersonalMapService::notFound);
        if (maps.countByOwnerId(ownerId) >= MAX_MAPS) throw new BadRequestException("지도는 최대 100개까지 저장할 수 있습니다.");
        var map = new PersonalMap(); map.setOwner(owner); map.setName(request.name().trim());
        replaceLayers(map, ownerId, request.layers() == null ? List.of() : request.layers());
        maps.saveAndFlush(map);
        return views(List.of(map), ownerId).get(0);
    }
    @Transactional
    public MapView update(Long ownerId, Long id, Update request) {
        lockActive(ownerId);
        var map = find(ownerId, id);
        checkRevision(map, request.expectedRevision());
        replaceLayers(map, ownerId, request.layers());
        map.setName(request.name().trim()); map.setRevision(map.getRevision() + 1);
        maps.flush();
        return views(List.of(map), ownerId).get(0);
    }
    @Transactional
    public void delete(Long ownerId, Long id, Long expectedRevision) {
        if (expectedRevision == null || expectedRevision < 0) throw new BadRequestException("revision을 확인해 주세요.");
        lockActive(ownerId);
        var map = find(ownerId, id); checkRevision(map, expectedRevision); maps.delete(map);
    }
    private void replaceLayers(PersonalMap map, Long ownerId, List<LayerInput> inputs) {
        var seen = new HashSet<Key>(); var replacements = new ArrayList<PersonalMapLayer>();
        for (var input : inputs) if (!seen.add(new Key(input.type(), input.sourceId())))
            throw new BadRequestException("중복된 레이어는 저장할 수 없습니다.");
        var authorized = labels(ownerId, seen);
        if (authorized.size() != seen.size()) throw notFound();
        for (var input : inputs) {
            var layer = new PersonalMapLayer(); layer.setMap(map); layer.setLayerOrder(replacements.size());
            layer.setType(input.type()); layer.setVisible(input.visible());
            switch (input.type()) {
                case PLACE -> layer.setPlace(entities.getReference(RecordPlace.class, input.sourceId()));
                case COLLECTION -> layer.setCollection(entities.getReference(PlaceCollection.class, input.sourceId()));
                case TRAVEL_PLAN -> layer.setTravelPlan(entities.getReference(TravelPlan.class, input.sourceId()));
                case INDEPENDENT_ROUTE -> layer.setRoute(entities.getReference(IndependentMapRoute.class, input.sourceId()));
            }
            replacements.add(layer);
        }
        map.getLayers().clear(); map.getLayers().addAll(replacements);
    }
    private record Key(PersonalMapLayer.Type type, Long id) {}
    private Key key(PersonalMapLayer layer) {
        Long id = switch (layer.getType()) {
                case PLACE -> layer.getPlace().getId();
                case COLLECTION -> layer.getCollection().getId();
                case TRAVEL_PLAN -> layer.getTravelPlan().getId();
                case INDEPENDENT_ROUTE -> layer.getRoute().getId();
            };
        return new Key(layer.getType(), id);
    }
    private List<MapView> views(List<PersonalMap> mapsToRender, Long ownerId) {
        var keys = new HashSet<Key>();
        for (var map : mapsToRender) for (var layer : map.getLayers()) keys.add(key(layer));
        var names = labels(ownerId, keys);
        var result = new ArrayList<MapView>();
        for (var map : mapsToRender) {
            var layers = new ArrayList<LayerView>();
            for (var layer : map.getLayers()) {
                var key = key(layer);
                if (names.containsKey(key)) layers.add(new LayerView(key.type(), key.id(), layer.isVisible(), names.get(key)));
            }
            result.add(new MapView(map.getId(), map.getName(), map.getRevision(), layers));
        }
        return result;
    }
    private Map<Key, String> labels(Long owner, Set<Key> keys) {
        var result = new HashMap<Key, String>();
        for (var type : PersonalMapLayer.Type.values()) {
            var ids = keys.stream().filter(key -> key.type() == type).map(Key::id).toList();
            String jpql = switch (type) {
                case PLACE -> "select p.id, p.name from RecordPlace p where p.id in :ids and p.ownerId = :owner";
                case COLLECTION -> "select p.id, p.name from PlaceCollection p where p.id in :ids and p.ownerId = :owner";
                case TRAVEL_PLAN -> "select p.id, p.name from TravelPlan p where p.id in :ids and p.owner.id = :owner";
                case INDEPENDENT_ROUTE -> "select p.id, p.title from IndependentMapRoute p where p.id in :ids and p.owner.id = :owner";
            };
            for (int offset = 0; offset < ids.size(); offset += 500) {
                List<Object[]> rows = entities.createQuery(jpql, Object[].class)
                        .setParameter("ids", ids.subList(offset, Math.min(offset + 500, ids.size())))
                        .setParameter("owner", owner).getResultList();
                for (var row : rows) result.put(new Key(type, (Long) row[0]), (String) row[1]);
            }
        }
        return result;
    }
    private void requireActive(Long owner) { if (!users.existsByIdAndActiveTrue(owner)) throw notFound(); }
    private void lockActive(Long owner) { users.findActiveForPreferenceUpdate(owner).orElseThrow(PersonalMapService::notFound); }
    private PersonalMap find(Long owner, Long id) { return maps.findByIdAndOwnerId(id, owner).orElseThrow(PersonalMapService::notFound); }
    private void checkRevision(PersonalMap map, Long expected) { if (expected == null || map.getRevision() != expected) throw new PreferenceConflictException(); }
    private static NotFoundException notFound() { return new NotFoundException("지도 또는 항목을 찾을 수 없습니다."); }
}
