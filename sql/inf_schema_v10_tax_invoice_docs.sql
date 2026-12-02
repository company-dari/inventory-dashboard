-- v10: Tax invoice document requirements
-- When tax_type = 'tax_invoice':
--   - vendor biz_reg_cert becomes REQUIRED
--   - vendor bank_book_copy becomes REQUIRED (new)
-- Also stores company biz reg download URL for the form.

-- 1. Add bank book copy path to inf_participants
ALTER TABLE inf_participants ADD COLUMN IF NOT EXISTS bank_book_file_path text;

-- 2. Add tax_invoice_email to inf_settings (company_info key)
-- Usage: UPDATE inf_settings SET value = jsonb_set(value::jsonb, '{tax_invoice_email}', '"email@example.com"')
--        WHERE key = 'company_info';

-- 3. Add company biz reg download path to inf_settings
-- Usage: UPDATE inf_settings SET value = jsonb_set(value::jsonb, '{biz_reg_download_url}', '"/api/public/company-doc/biz-reg"')
--        WHERE key = 'company_info';
