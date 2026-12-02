-- HEEDA Influencer — Settlement/Budget Redesign Migration v8
-- Date: 2026-09-14
-- Prerequisites: Backup completed (scripts/backup-20260914/)

-- ============================================================
-- 1. is_archived columns (from previous session, not yet applied)
-- ============================================================
ALTER TABLE inf_participants ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;
ALTER TABLE inf_campaigns ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;

-- ============================================================
-- 2. inf_participants — new columns
-- ============================================================
ALTER TABLE inf_participants ADD COLUMN IF NOT EXISTS collab_type text;
ALTER TABLE inf_participants ADD COLUMN IF NOT EXISTS identity_doc_file_path text;
ALTER TABLE inf_participants ADD COLUMN IF NOT EXISTS planned_payment_date date;

-- ============================================================
-- 3. inf_settlements — new columns
-- ============================================================
ALTER TABLE inf_settlements ADD COLUMN IF NOT EXISTS income_tax_amount numeric;
ALTER TABLE inf_settlements ADD COLUMN IF NOT EXISTS local_tax_amount numeric;
ALTER TABLE inf_settlements ADD COLUMN IF NOT EXISTS actual_paid_date date;
ALTER TABLE inf_settlements ADD COLUMN IF NOT EXISTS revision_message text;

-- ============================================================
-- 4. settlement_status CHECK — add new states
-- ============================================================
ALTER TABLE inf_participants DROP CONSTRAINT IF EXISTS inf_participants_settlement_status_check;
ALTER TABLE inf_participants ADD CONSTRAINT inf_participants_settlement_status_check
  CHECK (settlement_status IN ('none','not_sent','docs_requested','docs_submitted','payment_waiting','payment_requested','paid','expired'));

-- ============================================================
-- 5. payment_status CHECK — add new states
-- ============================================================
ALTER TABLE inf_settlements DROP CONSTRAINT IF EXISTS inf_settlements_payment_status_check;
ALTER TABLE inf_settlements ADD CONSTRAINT inf_settlements_payment_status_check
  CHECK (payment_status IN ('waiting','confirmed','requested','paid','on_hold'));

-- ============================================================
-- 6. CASCADE → RESTRICT on inf_settlements.participant_id
-- ============================================================
ALTER TABLE inf_settlements DROP CONSTRAINT IF EXISTS inf_settlements_participant_id_fkey;
ALTER TABLE inf_settlements ADD CONSTRAINT inf_settlements_participant_id_fkey
  FOREIGN KEY (participant_id) REFERENCES inf_participants(id) ON DELETE RESTRICT;

-- ============================================================
-- 7. UNIQUE constraint on participant_id (prevent duplicate settlements)
-- ============================================================
ALTER TABLE inf_settlements ADD CONSTRAINT inf_settlements_participant_unique UNIQUE (participant_id);

-- ============================================================
-- 8. inf_budget_history table
-- ============================================================
CREATE TABLE IF NOT EXISTS inf_budget_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid REFERENCES inf_campaigns(id),
  field_name text NOT NULL,
  old_value numeric,
  new_value numeric,
  reason text,
  changed_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_inf_budget_history_campaign ON inf_budget_history(campaign_id);

-- ============================================================
-- 9. Backfill: tax breakdown for existing settlements
-- ============================================================
UPDATE inf_settlements SET
  income_tax_amount = floor(gross_amount * 0.03),
  local_tax_amount = floor(floor(gross_amount * 0.03) * 0.1)
WHERE tax_type = 'business_income' AND income_tax_amount IS NULL;

UPDATE inf_settlements SET income_tax_amount = 0, local_tax_amount = 0
WHERE tax_type != 'business_income' AND income_tax_amount IS NULL;

-- Recalculate net_amount for business_income
UPDATE inf_settlements SET net_amount = gross_amount - income_tax_amount - local_tax_amount
WHERE tax_type = 'business_income';

-- ============================================================
-- 10. Backfill: collab_type from campaign
-- ============================================================
UPDATE inf_participants p SET collab_type = c.collab_type
FROM inf_campaigns c WHERE p.campaign_id = c.id AND p.collab_type IS NULL;
