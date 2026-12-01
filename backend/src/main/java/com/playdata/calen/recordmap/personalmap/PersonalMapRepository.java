package com.playdata.calen.recordmap.personalmap;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PersonalMapRepository extends JpaRepository<PersonalMap, Long> {
    List<PersonalMap> findAllByOwnerIdOrderByIdAsc(Long ownerId);
    Optional<PersonalMap> findByIdAndOwnerId(Long id, Long ownerId);
    long countByOwnerId(Long ownerId);
}
