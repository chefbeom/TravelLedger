CREATE TABLE IF NOT EXISTS drive_object_deletions (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    bucket VARCHAR(255) NOT NULL,
    object_key VARCHAR(600) NOT NULL,
    attempts INT NOT NULL,
    next_attempt_at DATETIME(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drive_object_deletions_due ON drive_object_deletions (next_attempt_at, id);
