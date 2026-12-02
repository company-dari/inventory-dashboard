-- Migration 001: Add is_archived columns for soft-delete (archive) support
-- Run in Supabase Dashboard → SQL Editor

ALTER TABLE inf_participants ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;
ALTER TABLE inf_campaigns ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;
