CREATE TABLE IF NOT EXISTS record_map_routes (
    id BIGINT NOT NULL AUTO_INCREMENT,
    owner_id BIGINT NOT NULL,
    title VARCHAR(120) NOT NULL,
    record_date DATE NULL,
    line_color VARCHAR(7) NOT NULL,
    memo VARCHAR(500) NULL,
    points_json TEXT NOT NULL,
    created_at DATETIME(6) NOT NULL,
    updated_at DATETIME(6) NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_record_map_route_owner FOREIGN KEY (owner_id) REFERENCES app_users(id) ON DELETE CASCADE,
    INDEX idx_record_map_route_owner_id (owner_id, id)
);
