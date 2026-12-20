CREATE TABLE IF NOT EXISTS calendar_diaries (
    id BIGINT NOT NULL AUTO_INCREMENT,
    owner_id BIGINT NOT NULL,
    diary_date DATE NOT NULL,
    diary_text TEXT NOT NULL,
    links_json TEXT NOT NULL,
    deleted BOOLEAN NOT NULL DEFAULT FALSE,
    version BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_calendar_diaries_owner FOREIGN KEY (owner_id) REFERENCES app_users(id),
    CONSTRAINT uk_calendar_diaries_owner_date UNIQUE (owner_id, diary_date)
);
