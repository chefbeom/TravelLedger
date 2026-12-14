package com.playdata.calen.drive.repository;

import com.playdata.calen.drive.domain.DriveObjectDeletion;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.transaction.annotation.Transactional;

public interface DriveObjectDeletionRepository extends JpaRepository<DriveObjectDeletion, Long> {
    Optional<DriveObjectDeletion> findFirstByOrderByNextAttemptAtAsc();
    @Transactional(readOnly = true)
    boolean existsByNextAttemptAtLessThanEqual(LocalDateTime now);

    @Transactional(readOnly = true)
    List<DriveObjectDeletion> findTop50ByNextAttemptAtLessThanEqualOrderByNextAttemptAtAscIdAsc(LocalDateTime now);
}
