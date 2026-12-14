package com.playdata.calen.drive.service;

import com.playdata.calen.common.jobs.WorkLeaseService;
import com.playdata.calen.drive.domain.DriveObjectDeletion;
import com.playdata.calen.drive.repository.DriveObjectDeletionRepository;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Slf4j
public class DriveObjectDeletionQueue {
    private final DriveObjectDeletionRepository deletions;
    private final DriveStorageService storage;
    private final WorkLeaseService leases;
    private final MeterRegistry metrics;
    private volatile QueueSnapshot snapshot = new QueueSnapshot(0, 0);

    private record QueueSnapshot(long pending, long oldestDueDelaySeconds) {}

    public record ObjectLocation(String bucket, String key) {}

    @PostConstruct
    void registerMetrics() {
        metrics.gauge("calen.drive.deletion.pending", this, queue -> queue.snapshot.pending());
        metrics.gauge("calen.drive.deletion.oldest_due_delay_seconds", this, queue -> queue.snapshot.oldestDueDelaySeconds());
        metrics.counter("calen.drive.deletion.succeeded");
        metrics.counter("calen.drive.deletion.failed");
        metrics.counter("calen.drive.deletion.retries_scheduled");
    }

    private void refreshSnapshot() {
        try {
            long pending = deletions.count();
            long delay = deletions.findFirstByOrderByNextAttemptAtAsc()
                    .map(job -> Math.max(0, Duration.between(job.getNextAttemptAt(), LocalDateTime.now()).toSeconds()))
                    .orElse(0L);
            snapshot = new QueueSnapshot(pending, delay);
        } catch (RuntimeException failure) {
            log.warn("Drive deletion metrics snapshot refresh failed: failureType={}", failure.getClass().getSimpleName());
        }
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void enqueue(List<ObjectLocation> locations) {
        LocalDateTime now = LocalDateTime.now();
        deletions.saveAll(locations.stream().distinct()
                .map(location -> new DriveObjectDeletion(location.bucket(), location.key(), now)).toList());
    }

    // The lease is a DB record, not a transaction or a borrowed connection around MinIO I/O.
    @Scheduled(fixedDelayString = "${app.drive.cleanup.poll-delay-ms:15000}", initialDelayString = "${app.drive.cleanup.poll-delay-ms:15000}")
    public void drain() {
        try {
            drainDue();
        } finally {
            refreshSnapshot();
        }
    }

    private void drainDue() {
        if (!storage.supportsStorage()) return;
        if (!deletions.existsByNextAttemptAtLessThanEqual(LocalDateTime.now())) return;
        try (var lease = leases.tryAcquire("drive-object-deletion", Duration.ofMinutes(2))) {
            if (lease == null) return;
            for (var job : deletions.findTop50ByNextAttemptAtLessThanEqualOrderByNextAttemptAtAscIdAsc(LocalDateTime.now())) {
                if (!lease.isValid()) return;
                try {
                    storage.deleteQueuedObject(job.getBucket(), job.getObjectKey());
                } catch (RuntimeException failure) {
                    if (!lease.isValid()) return;
                    job.scheduleRetry(LocalDateTime.now());
                    deletions.save(job);
                    metrics.counter("calen.drive.deletion.failed").increment();
                    metrics.counter("calen.drive.deletion.retries_scheduled").increment();
                    log.warn("Drive storage cleanup will retry: jobId={}, attempts={}, failureType={}",
                            job.getId(), job.getAttempts(), failure.getClass().getSimpleName());
                    continue;
                }
                if (!lease.isValid()) return;
                deletions.deleteById(job.getId());
                metrics.counter("calen.drive.deletion.succeeded").increment();
            }
        }
    }
}
