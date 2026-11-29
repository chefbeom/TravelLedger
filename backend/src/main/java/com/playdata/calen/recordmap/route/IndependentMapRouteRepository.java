package com.playdata.calen.recordmap.route;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface IndependentMapRouteRepository extends JpaRepository<IndependentMapRoute, Long> {
    List<IndependentMapRoute> findAllByOwnerIdOrderByIdDesc(Long ownerId);
    Optional<IndependentMapRoute> findByIdAndOwnerId(Long id, Long ownerId);
    long countByOwnerId(Long ownerId);
}
