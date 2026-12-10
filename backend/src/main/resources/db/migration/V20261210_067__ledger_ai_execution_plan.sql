ALTER TABLE ledger_ai_analysis_histories ADD COLUMN execution_plan_json LONGTEXT NULL;
ALTER TABLE ledger_ai_analysis_histories ADD COLUMN execution_match_key VARCHAR(64) NULL;
CREATE INDEX idx_ledger_ai_execution_match ON ledger_ai_analysis_histories (owner_id, execution_match_key, status, created_at);
