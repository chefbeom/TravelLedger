# Environment Configuration Contract

Updated: 2026-06-30

This contract keeps the checked environment examples aligned with `backend/src/main/resources/application.yml`. It exists because auth, remember-me, MinIO, Redis, OCR, LM Studio, n8n, migration, and backup settings are security-sensitive: a missing or stale variable can silently disable a control or expose an internal endpoint.

## Sync model

```mermaid
flowchart LR
    A["application.yml placeholders"] --> G["scripts/verify-env-sync.ps1"]
    B[".env.example"] --> G
    C[".env.oci.app.example"] --> G
    D["docs/env_configuration_contract.md"] --> G
    G --> R["config-sync CI job"]
    R --> Q["release-gate"]
```

## Required groups

| Group | Variables |
| --- | --- |
| Database and migrations | `DB_URL`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_DRIVER`, `DB_SERVER`, `DB_ID`, `DB_USER`, `DB_PASS`, `DB_PASSWORD`, `JPA_SHOW_SQL`, `JPA_FORMAT_SQL`, `H2_CONSOLE_ENABLED`, `DB_MIGRATION_ENABLED`, `DB_MIGRATION_BASELINE_ON_MIGRATE`, `DB_MIGRATION_BASELINE_VERSION`, `DB_MIGRATION_VALIDATE_ON_MIGRATE`, `JPA_DEFAULT_BATCH_FETCH_SIZE`, `APP_SCHEMA_LEGACY_UPDATERS_ENABLED` |
| Kakao identity and unlink preparation | `KAKAO_EXPECTED_APP_ID`, `KAKAO_ADMIN_APP_ID` (explicit operator attestation), `KAKAO_TOKEN_INFO_URI`, `KAKAO_ADMIN_KEY` (server-only secret), `KAKAO_UNLINK_URI` |
| Place search | `KAKAO_LOCAL_REST_API_KEY` (server-only secret; Kakao app must have 카카오맵 enabled), `KAKAO_LOCAL_BASE_URL` |
| Object storage and presigned URLs | `MINIO_API`, `MINIO_API_INTERNAL_URL`, `MINIO_PUBLIC_API`, `MINIO_NAME`, `MINIO_ACCESS_KEY`, `MINIO_SECRET`, `MINIO_SECRET_KEY`, `MINIO_CLOUD_BUCKET`, `MINIO_BUCKET`, `MINIO_WORKSPACE_BUCKET`, `MINIO_PRESIGNED_URL_EXPIRY_SECONDS`, `MINIO_STORAGE_CAPACITY_BYTES` |
| Auth/session and seed | `JWT_KEY`, `JWT_EXPIRE`, `SESSION_SEAL_KEY`, `OPS_CONTROL_SEAL_KEY`, `WITHDRAWAL_TASK_SEAL_KEY`, `PUBLIC_MEDIA_KEY`, `SESSION_COOKIE_SECURE`, `REMEMBER_ME_SECURE_COOKIE`, `CSRF_COOKIE_SECURE`, `APP_SEED_ENABLED`, `APP_SEED_ALLOW_INSECURE_DEFAULT_CREDENTIALS` |
| Travel integrations and media | `TRAVEL_EXCHANGE_RATE_BASE_URL`, `TRAVEL_EXCHANGE_RATE_CACHE_MINUTES`, `TRAVEL_REVERSE_GEOCODE_BASE_URL`, `TRAVEL_REVERSE_GEOCODE_USER_AGENT`, `TRAVEL_REVERSE_GEOCODE_REQUEST_MIN_INTERVAL_MS`, `TRAVEL_REVERSE_GEOCODE_CACHE_TTL_HOURS`, `TRAVEL_SUMMARY_CACHE_TTL_SECONDS`, `TRAVEL_MEDIA_DOWNLOAD_CACHE_TTL_SECONDS`, `TRAVEL_THUMBNAIL_BACKFILL_ENABLED`, `TRAVEL_THUMBNAIL_BACKFILL_FIXED_DELAY_MS`, `TRAVEL_THUMBNAIL_BACKFILL_INITIAL_DELAY_MS`, `TRAVEL_THUMBNAIL_BACKFILL_PAGE_SIZE`, `TRAVEL_THUMBNAIL_BACKFILL_MAX_ITEMS_PER_RUN`, `TRAVEL_MEDIA_STORAGE_PATH`, `TRAVEL_MEDIA_OBJECT_PREFIX`, `TRAVEL_PRESIGNED_UPLOAD_ENABLED` |
| Ledger OCR | `LEDGER_OCR_ENABLED`, `LEDGER_OCR_IMAGE_STORAGE_ID`, `LEDGER_OCR_BASE_URL`, `LEDGER_OCR_WORKFLOW_URL`, `LEDGER_OCR_API_KEY`, `LEDGER_OCR_CONNECT_TIMEOUT`, `LEDGER_OCR_READ_TIMEOUT`, `LEDGER_OCR_MAX_FILE_SIZE` |
| Recurring household ledger | `APP_LEDGER_RECURRING_ENABLED`, `APP_LEDGER_RECURRING_CRON`, `APP_LEDGER_RECURRING_ZONE` |
| Ledger AI provider | `APP_LEDGER_AI_ENABLED`, `APP_LEDGER_AI_PROVIDER`, `APP_LEDGER_AI_WORKFLOW_URL`, `APP_LEDGER_AI_API_KEY`, `APP_LEDGER_AI_API_KEY_HEADER`, `APP_LEDGER_AI_MODEL`, `APP_LEDGER_AI_LMSTUDIO_BASE_URL`, `APP_LEDGER_AI_LMSTUDIO_CHAT_PATH`, `APP_LEDGER_AI_LMSTUDIO_MODELS_PATH`, `APP_LEDGER_AI_LMSTUDIO_API_KEY`, `APP_LEDGER_AI_OPENAI_BASE_URL`, `APP_LEDGER_AI_OPENAI_CHAT_PATH`, `APP_LEDGER_AI_OPENAI_MODELS_PATH`, `APP_LEDGER_AI_OPENAI_API_KEY`, `APP_LEDGER_AI_TEMPERATURE`, `APP_LEDGER_AI_MAX_TOKENS`, `APP_LEDGER_AI_CONNECT_TIMEOUT`, `APP_LEDGER_AI_READ_TIMEOUT`, `APP_LEDGER_AI_ENFORCE_PROVIDER_URL_ALLOWLIST`, `APP_LEDGER_AI_ALLOWED_PROVIDER_HOSTS`, `APP_LEDGER_AI_HISTORY_RETENTION_ENABLED`, `APP_LEDGER_AI_HISTORY_RETENTION_DAYS`, `APP_LEDGER_AI_HISTORY_RETENTION_CRON`, `APP_LEDGER_AI_HISTORY_RETENTION_ZONE` |
| Redis state and cache | `REDIS_CACHE_HOST`, `REDIS_CACHE_PORT`, `REDIS_CACHE_PASSWORD`, `REDIS_CACHE_USERNAME`, `REDIS_CACHE_KEY_PREFIX`, `REDIS_CACHE_DATABASE`, `REDIS_CACHE_SSL`, `REDIS_STATE_HOST`, `REDIS_STATE_PORT`, `REDIS_STATE_PASSWORD`, `REDIS_STATE_USERNAME`, `REDIS_STATE_KEY_PREFIX`, `REDIS_STATE_DATABASE`, `REDIS_STATE_SSL` |
| Direct-share access log privacy | `APP_DRIVE_DIRECT_SHARE_AUDIT_ANONYMIZATION_ENABLED` enables bounded cleanup of existing direct-share client identifiers; new direct-share access records are anonymous regardless of this flag. |
| Unknown login failure privacy | `APP_UNKNOWN_LOGIN_AUDIT_ANONYMIZATION_ENABLED` enables bounded classification of historical unknown-ID failures; newly written unknown-ID failures remain anonymous even when the worker is paused. Requires migration `V20261103_042`. |
| Performance limits and metrics | `LEDGER_OCR_MAX_PENDING_PER_USER`, `LEDGER_OCR_WORKERS`, `LEDGER_OCR_QUEUE_CAPACITY`, `APP_LEDGER_AI_MAX_CONCURRENT`, `APP_LEDGER_AI_MAX_WAITING`, `APP_LEDGER_AI_WAIT_TIMEOUT`, `APP_LEDGER_AI_WORKERS`, `APP_LEDGER_AI_QUEUE_CAPACITY`, `APP_HTTP_ASYNC_WORKERS`, `APP_HTTP_ASYNC_QUEUE_CAPACITY`, `APP_HTTP_ASYNC_TIMEOUT_MILLIS`, `APP_HTTP_MAP_WORKERS`, `APP_HTTP_MAP_QUEUE_CAPACITY`, `APP_HTTP_METRICS_HISTOGRAM_ENABLED`, `DRIVE_MAX_ZIP_FILES`, `DRIVE_MAX_ZIP_BYTES`, `TRAVEL_REVERSE_GEOCODE_QUEUE_CAPACITY`, `APP_SHARED_SESSION_ENABLED` |
| Family/support and data ops | `FAMILY_MEDIA_STORAGE_PATH`, `FAMILY_MEDIA_OBJECT_PREFIX`, `SUPPORT_ATTACHMENT_STORAGE_PATH`, `SUPPORT_ATTACHMENT_STORAGE_ID`, `DATA_OPS_BACKUP_EXECUTION_MODE`, `DATA_OPS_BACKUP_AGENT_URL`, `DATA_OPS_BACKUP_AGENT_TOKEN`, `DATA_OPS_BACKUP_AGENT_CONNECT_TIMEOUT`, `DATA_OPS_BACKUP_AGENT_READ_TIMEOUT`, `DATA_OPS_BACKUP_WORKDIR`, `DATA_OPS_BACKUP_REMOTE_NAME`, `DATA_OPS_BACKUP_REMOTE_DIR`, `DATA_OPS_MINIO_BACKUP_REMOTE_DIR`, `DATA_OPS_ARCHIVE_REMOTE_DIR`, `DATA_OPS_PROJECT_KEY`, `DATA_OPS_SECONDARY_BACKUP_ENABLED`, `DATA_OPS_SECONDARY_BACKUP_DIR`, `DATA_OPS_RCLONE_CONFIG_PATH`, `DATA_OPS_BACKUP_ZONE`, `DATA_OPS_DB_BACKUP_ENABLED`, `DATA_OPS_DB_BACKUP_CRON`, `DATA_OPS_MINIO_BACKUP_ENABLED`, `DATA_OPS_MINIO_BACKUP_CRON` |

## Safety rules enforced by CI

| Rule | Reason |
| --- | --- |
| Every uppercase Spring placeholder in `application.yml` must appear in `.env.example` and `.env.oci.app.example`. | Prevents deployment drift when a new backend setting is introduced. |
| Every required group variable must be referenced by `application.yml`, both env examples, and this document. | Keeps the operational contract explicit instead of relying on ad hoc comments. |
| Compose-only variables must match the allowlist in `scripts/verify-env-sync.ps1`. | Stops accidental committed variables that are not consumed by the app. |
| Boolean-like values must be literal `true` or `false`. | Prevents shell/YAML ambiguity and typo-driven disabled controls. |
| Secret-like example values must be blank or approved placeholders such as `change-me-*`. | Reduces the chance of committing real API keys or passwords. |
| LM Studio examples must keep `APP_LEDGER_AI_LMSTUDIO_BASE_URL=http://your-lm-studio-host:1234`, `APP_LEDGER_AI_LMSTUDIO_CHAT_PATH=/api/v1/chat`, `APP_LEDGER_AI_LMSTUDIO_MODELS_PATH=/api/v1/models`, and `APP_LEDGER_AI_MODEL=auto`. | Matches the local LM Studio API surface shown by the app and avoids pinning a model that may not be loaded. |
| `APP_LEDGER_AI_ALLOWED_PROVIDER_HOSTS` must include `your-lm-studio-host`. | Keeps the Windows/WSL LM Studio bridge usable when provider URL allowlist is enabled. |
| `.env.oci.app.example` must set `APP_LEDGER_AI_ENFORCE_PROVIDER_URL_ALLOWLIST=true`. | Production-like deployments should explicitly restrict LM Studio/n8n hosts. |
| `MINIO_PRESIGNED_URL_EXPIRY_SECONDS` must be an integer no larger than 604800 seconds. | Prevents accidental extremely long-lived presigned URLs in examples. |

## Change checklist

When adding or renaming a runtime setting:

1. Add the placeholder to `backend/src/main/resources/application.yml`.
2. Add safe example values to `.env.example` and `.env.oci.app.example`.
3. Add compose-only names to the verifier allowlist only when the backend does not consume them directly.
4. Add the variable to the relevant group in this document and `scripts/verify-env-sync.ps1`.
5. Keep real `.env` files, SSH keys, API keys, and production passwords out of git.
