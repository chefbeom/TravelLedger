ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS excel_import_source_key VARCHAR(64) NULL;
CREATE INDEX IF NOT EXISTS idx_ledger_entries_owner_excel_source ON ledger_entries (owner_id, excel_import_source_key);
