package com.playdata.calen.recordmap.repository;

import com.playdata.calen.recordmap.domain.RecordPlace;
import java.time.LocalDate;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.*;
import org.springframework.data.repository.query.Param;

public interface RecordPlaceRepository extends JpaRepository<RecordPlace, Long> {
    Optional<RecordPlace> findByIdAndOwnerId(Long id, Long ownerId);
    Optional<RecordPlace> findByOwnerIdAndSourceTravelRecordId(Long ownerId, Long sourceTravelRecordId);
    String VISIBLE_QUERY = """
        select p from RecordPlace p where p.ownerId = :ownerId
        and (:collectionId is null or exists (select c.id from RecordPlace linked join linked.collections c where linked.id = p.id and c.id = :collectionId))
        and (:state = 'ALL'
            or (:state = 'VISITED' and (p.manuallyVisited = true or exists (select t.id from TravelExpenseRecord t where t.id = p.sourceTravelRecordId and t.plan.owner.id = :ownerId) or exists (select v.id from PlaceVisit v where v.place.id = p.id and v.ownerId = :ownerId and v.visitDate is not null)))
            or (:state = 'WANTED' and p.manuallyVisited = false and not exists (select t.id from TravelExpenseRecord t where t.id = p.sourceTravelRecordId and t.plan.owner.id = :ownerId) and not exists (select v.id from PlaceVisit v where v.place.id = p.id and v.ownerId = :ownerId and v.visitDate is not null)))
        and ((:fromDate is null and :toDate is null)
            or exists (select v.id from PlaceVisit v where v.place.id = p.id and (:fromDate is null or v.visitDate >= :fromDate) and (:toDate is null or v.visitDate <= :toDate))
            or exists (select t.id from TravelExpenseRecord t where t.id = p.sourceTravelRecordId and t.plan.owner.id = :ownerId and (:fromDate is null or t.expenseDate >= :fromDate) and (:toDate is null or t.expenseDate <= :toDate)))
        and (:search is null or lower(p.name) like :search escape '!'
            or lower(coalesce(p.country, '')) like :search escape '!'
            or lower(coalesce(p.region, '')) like :search escape '!'
            or (:privateFields = true and (lower(coalesce(p.memo, '')) like :search escape '!'
                or exists (select v.id from PlaceVisit v where v.place.id = p.id and v.ownerId = :ownerId
                    and (:fromDate is null or v.visitDate >= :fromDate) and (:toDate is null or v.visitDate <= :toDate)
                    and (lower(v.title) like :search escape '!' or lower(coalesce(v.memo, '')) like :search escape '!'))
                or exists (select t.id from TravelExpenseRecord t where t.id = p.sourceTravelRecordId and t.plan.owner.id = :ownerId
                    and (:fromDate is null or t.expenseDate >= :fromDate) and (:toDate is null or t.expenseDate <= :toDate)
                    and (lower(t.title) like :search escape '!' or lower(coalesce(t.memo, '')) like :search escape '!')))))
        """;
    @Query(VISIBLE_QUERY)
    Page<RecordPlace> findVisible(@Param("ownerId") Long ownerId, @Param("collectionId") Long collectionId,
        @Param("state") String state, @Param("fromDate") LocalDate fromDate, @Param("toDate") LocalDate toDate,
        @Param("search") String search, @Param("privateFields") boolean privateFields, Pageable pageable);

    @Query(VISIBLE_QUERY + """
        and p.latitude >= :south and p.latitude <= :north
        and ((:crosses = false and p.longitude >= :west and p.longitude <= :east)
          or (:crosses = true and (p.longitude >= :west or p.longitude <= :east))
          or (:east = 180.0 and p.longitude = -180.0)
          or (:west = -180.0 and p.longitude = 180.0))
        """)
    Page<RecordPlace> findVisibleInViewport(@Param("ownerId") Long ownerId, @Param("collectionId") Long collectionId,
        @Param("state") String state, @Param("fromDate") LocalDate fromDate, @Param("toDate") LocalDate toDate,
        @Param("search") String search, @Param("privateFields") boolean privateFields,
        @Param("south") double south, @Param("west") double west, @Param("north") double north,
        @Param("east") double east, @Param("crosses") boolean crosses, Pageable pageable);

    interface CollectionCount { Long getCollectionId(); long getTotal(); }
    @Query("select c.id as collectionId, count(p.id) as total from RecordPlace p join p.collections c where p.ownerId = :owner and c.ownerId = :owner group by c.id")
    java.util.List<CollectionCount> countCollections(@Param("owner") Long owner);

    @Modifying @Query(value = "delete from record_map_collection_places where collection_id = :id", nativeQuery = true)
    void detachCollection(@Param("id") Long id);
}
