-- v9: Settlement-level ID document tracking + access log

-- 1. Add ID doc metadata columns to inf_settlements
ALTER TABLE inf_settlements ADD COLUMN IF NOT EXISTS id_doc_path text;
ALTER TABLE inf_settlements ADD COLUMN IF NOT EXISTS id_doc_original_name text;
ALTER TABLE inf_settlements ADD COLUMN IF NOT EXISTS id_doc_uploaded_at timestamptz;
ALTER TABLE inf_settlements ADD COLUMN IF NOT EXISTS id_doc_uploaded_by text;

-- 2. Access log table for document operations
CREATE TABLE IF NOT EXISTS inf_settlement_doc_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_id uuid NOT NULL REFERENCES inf_settlements(id) ON DELETE CASCADE,
  user_id text NOT NULL,
  action text NOT NULL CHECK (action IN ('upload','view','download','replace','delete')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_settlement_doc_access_sid ON inf_settlement_doc_access(settlement_id);
CREATE INDEX IF NOT EXISTS idx_settlement_doc_access_at ON inf_settlement_doc_access(created_at);

-- 3. Backfill: copy existing participant-level identity doc paths to settlements
UPDATE inf_settlements s
SET id_doc_path = p.identity_doc_file_path,
    id_doc_uploaded_at = p.updated_at,
    id_doc_uploaded_by = 'influencer'
FROM inf_participants p
WHERE s.participant_id = p.id
  AND p.identity_doc_file_path IS NOT NULL
  AND s.id_doc_path IS NULL;
