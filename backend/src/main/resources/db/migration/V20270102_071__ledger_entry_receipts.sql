-- Links a saved entry to the image analysis whose photo it came from. Existing entries stay unlinked.
ALTER TABLE ledger_entries ADD COLUMN IF NOT EXISTS receipt_analysis_id BIGINT NULL;
CREATE INDEX IF NOT EXISTS idx_ledger_entries_owner_receipt ON ledger_entries (owner_id, receipt_analysis_id);
