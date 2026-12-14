package com.playdata.calen.drive.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

import com.playdata.calen.common.jobs.WorkLeaseService;
import com.playdata.calen.drive.domain.DriveObjectDeletion;
import com.playdata.calen.drive.repository.DriveObjectDeletionRepository;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.LocalDateTime;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class DriveObjectDeletionQueueMetricsTest {
    @Test void scrapingReadsOnlySnapshotAndCountersAreRegisteredAtZero() {
        var repository = mock(DriveObjectDeletionRepository.class);
        var storage = mock(DriveStorageService.class);
        var registry = new SimpleMeterRegistry();
        var queue = new DriveObjectDeletionQueue(repository, storage, mock(WorkLeaseService.class), registry);
        queue.registerMetrics();
        assertThat(registry.get("calen.drive.deletion.pending").gauge().value()).isZero();
        assertThat(registry.get("calen.drive.deletion.oldest_due_delay_seconds").gauge().value()).isZero();
        assertThat(registry.get("calen.drive.deletion.succeeded").counter().count()).isZero();
        assertThat(registry.get("calen.drive.deletion.failed").counter().count()).isZero();
        assertThat(registry.get("calen.drive.deletion.retries_scheduled").counter().count()).isZero();
        verifyNoInteractions(repository);

        when(repository.count()).thenReturn(3L);
        when(repository.findFirstByOrderByNextAttemptAtAsc()).thenReturn(Optional.of(
                new DriveObjectDeletion("fixture", "fixture", LocalDateTime.now().minusSeconds(20))));
        queue.drain();
        clearInvocations(repository);
        assertThat(registry.get("calen.drive.deletion.pending").gauge().value()).isEqualTo(3);
        assertThat(registry.get("calen.drive.deletion.oldest_due_delay_seconds").gauge().value()).isGreaterThanOrEqualTo(20);
        verifyNoInteractions(repository);
    }
}
