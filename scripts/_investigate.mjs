#!/usr/bin/env node
/**
 * 임시 조사 스크립트 — 커밋 안 함
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dirname, '..', '.env.local');
const envContent = readFileSync(envPath, 'utf-8');
const env = {};
for (const line of envContent.split('\n')) {
  const m = line.match(/^(\w+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}

const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });

async function main() {
  // 1. 정산 레코드 전체
  const { data: settlements } = await supabase.from('inf_settlements').select('*').order('created_at', { ascending: false });
  console.log('\n=== 정산 레코드 (inf_settlements) ===');
  for (const s of settlements) {
    const { data: p } = await supabase.from('inf_participants').select('name, display_name, fee, settlement_status').eq('id', s.participant_id).single();
    console.log(`  ID: ${s.id}`);
    console.log(`  참여자: ${p?.name || p?.display_name} (fee=${p?.fee}, participant.settlement_status=${p?.settlement_status})`);
    console.log(`  payment_status: ${s.payment_status}`);
    console.log(`  gross_amount: ${s.gross_amount}, tax_amount: ${s.tax_amount}, net_amount: ${s.net_amount}`);
    console.log(`  tax_type: ${s.tax_type}, tax_rate: ${s.tax_rate}`);
    console.log(`  paid_date: ${s.paid_date}`);
    console.log(`  created_at: ${s.created_at}`);
    console.log('');
  }

  // 2. 하엔 날짜 필드 전체
  console.log('\n=== 하엔 참여자 날짜 필드 ===');
  const { data: hayens } = await supabase.from('inf_participants').select('*').or('name.ilike.%하엔%,name.ilike.%하옌%,display_name.ilike.%하엔%,display_name.ilike.%하옌%');
  for (const h of hayens) {
    console.log(`  ID: ${h.id}`);
    console.log(`  name: ${h.name}, display_name: ${h.display_name}`);
    console.log(`  draft_received_at: ${h.draft_received_at}`);
    console.log(`  edit_received_at: ${h.edit_received_at}`);
    console.log(`  uploaded_at: ${h.uploaded_at}`);
    console.log(`  confirmed_draft_date: ${h.confirmed_draft_date}`);
    console.log(`  confirmed_edit_date: ${h.confirmed_edit_date}`);
    console.log(`  confirmed_upload_date: ${h.confirmed_upload_date}`);
    console.log(`  draft_date: ${h.draft_date}`);
    console.log(`  edit_date: ${h.edit_date}`);
    console.log(`  upload_date: ${h.upload_date}`);
    console.log(`  planned_draft_date: ${h.planned_draft_date}`);
    console.log(`  planned_edit_date: ${h.planned_edit_date}`);
    console.log(`  planned_upload_date: ${h.planned_upload_date}`);
    console.log(`  published_url: ${h.published_url}`);
    console.log(`  settlement_status: ${h.settlement_status}`);
    console.log(`  created_at: ${h.created_at}`);
    console.log('');
  }

  // 3. yeeeh__l 날짜 필드
  console.log('\n=== yeeeh__l 참여자 ===');
  const { data: yeeeh } = await supabase.from('inf_participants').select('*').or('name.ilike.%yeeeh%,display_name.ilike.%yeeeh%');
  for (const y of yeeeh) {
    console.log(`  ID: ${y.id}`);
    console.log(`  name: ${y.name}, display_name: ${y.display_name}`);
    console.log(`  settlement_status: ${y.settlement_status}`);
    console.log(`  draft_received_at: ${y.draft_received_at}`);
    console.log(`  edit_received_at: ${y.edit_received_at}`);
    console.log(`  uploaded_at: ${y.uploaded_at}`);
    console.log(`  fee: ${y.fee}`);
    console.log('');
  }

  // 4. 2608 무가시딩 캠페인
  console.log('\n=== 2608 무가시딩 캠페인 ===');
  const { data: camps } = await supabase.from('inf_campaigns').select('*').ilike('name', '%2608%');
  for (const c of camps) {
    console.log(`  ID: ${c.id}`);
    console.log(`  name: ${c.name}`);
    console.log(`  month: ${c.month}`);
    console.log(`  status: ${c.status}`);
    console.log(`  collab_type: ${c.collab_type}`);
    console.log('');
  }

  // 5. 모든 참여자의 timestamptz 필드 - UTC/KST 확인용
  console.log('\n=== 날짜 시간대 확인 (모든 활성 참여자) ===');
  const { data: allParts } = await supabase.from('inf_participants').select('id, name, display_name, draft_received_at, edit_received_at, uploaded_at, confirmed_draft_date, confirmed_edit_date, confirmed_upload_date').neq('status', 'cancelled');
  for (const p of allParts) {
    const hasTimestamps = p.draft_received_at || p.edit_received_at || p.uploaded_at;
    if (!hasTimestamps) continue;
    console.log(`  ${p.name || p.display_name}:`);
    if (p.draft_received_at) console.log(`    draft_received_at: ${p.draft_received_at}`);
    if (p.edit_received_at) console.log(`    edit_received_at: ${p.edit_received_at}`);
    if (p.uploaded_at) console.log(`    uploaded_at: ${p.uploaded_at}`);
    if (p.confirmed_draft_date) console.log(`    confirmed_draft_date: ${p.confirmed_draft_date}`);
    if (p.confirmed_edit_date) console.log(`    confirmed_edit_date: ${p.confirmed_edit_date}`);
    if (p.confirmed_upload_date) console.log(`    confirmed_upload_date: ${p.confirmed_upload_date}`);
  }
}

main().catch(console.error);
