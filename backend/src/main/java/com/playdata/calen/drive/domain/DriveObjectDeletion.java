package com.playdata.calen.drive.domain;

import jakarta.persistence.*;
import java.time.LocalDateTime;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "drive_object_deletions", indexes = @Index(
        name = "idx_drive_object_deletions_due", columnList = "next_attempt_at,id"))
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class DriveObjectDeletion {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    @Column(nullable = false, length = 255)
    private String bucket;
    @Column(nullable = false, length = 600)
    private String objectKey;
    @Column(nullable = false)
    private int attempts;
    @Column(nullable = false)
    private LocalDateTime nextAttemptAt;

    public DriveObjectDeletion(String bucket, String objectKey, LocalDateTime nextAttemptAt) {
        this.bucket = bucket;
        this.objectKey = objectKey;
        this.nextAttemptAt = nextAttemptAt;
    }

    public void scheduleRetry(LocalDateTime now) {
        attempts = Math.min(attempts + 1, 1_000_000);
        nextAttemptAt = now.plusSeconds(Math.min(3600, 15L << Math.min(attempts - 1, 8)));
    }
}
