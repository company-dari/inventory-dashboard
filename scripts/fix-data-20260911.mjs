#!/usr/bin/env node
/**
 * HEEDA 데이터 수정 — 2026-09-11
 * 실행: node scripts/fix-data-20260911.mjs
 *
 * 수정 항목:
 *   D-1: yeeeh__l — inf_settlements 중복/미동기 레코드 paid 처리
 *   D-2: 하옌 — edit_received_at(KST 09/09) < draft_received_at(KST 09/10) 순서 위반
 *        → 실제 날짜 확인 후 수정 (현재 스크립트에서는 UTC/KST 분석 결과만 로그)
 *   D-3: 2608 무가시딩 — month 필드 2026-09 → 2026-08
 *
 * 로그 파일: scripts/fix-data-20260911.log
 */

import { createClient } from '@supabase/supabase-js';
import { readFileSync, writeFileSync } from 'fs';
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

const log = [];
function logEntry(msg) {
  const ts = new Date().toISOString();
  const entry = `[${ts}] ${msg}`;
  console.log(entry);
  log.push(entry);
}

async function main() {
  logEntry('=== HEEDA 데이터 수정 시작 ===');

  // ─── D-1: yeeeh__l settlement 레코드 동기화 ───
  logEntry('');
  logEntry('--- D-1: yeeeh__l settlement 동기화 ---');

  const YEEEH_PARTICIPANT_ID = '13a9f596-bc35-4dbb-8350-0ae778ab00eb';
  const YEEEH_WAITING_SETTLEMENT_ID = '0bf861a2-8457-430e-ac40-a43fc9f891a2';

  // 수정 전 값
  const { data: beforeSettlement } = await supabase
    .from('inf_settlements')
    .select('id, payment_status, paid_date, gross_amount, net_amount')
    .eq('id', YEEEH_WAITING_SETTLEMENT_ID)
    .single();

  logEntry(`  수정 전: settlement ${YEEEH_WAITING_SETTLEMENT_ID}`);
  logEntry(`    payment_status: ${beforeSettlement.payment_status}`);
  logEntry(`    paid_date: ${beforeSettlement.paid_date}`);

  // yeeeh__l의 다른 paid 레코드에서 paid_date 가져오기
  const { data: paidRecords } = await supabase
    .from('inf_settlements')
    .select('paid_date')
    .eq('participant_id', YEEEH_PARTICIPANT_ID)
    .eq('payment_status', 'paid')
    .limit(1);

  const paidDate = paidRecords?.[0]?.paid_date || '2026-09-10';

  // 수정 실행
  const { error: e1 } = await supabase
    .from('inf_settlements')
    .update({ payment_status: 'paid', paid_date: paidDate })
    .eq('id', YEEEH_WAITING_SETTLEMENT_ID);

  if (e1) {
    logEntry(`  ❌ 수정 실패: ${e1.message}`);
  } else {
    // 수정 후 값
    const { data: afterSettlement } = await supabase
      .from('inf_settlements')
      .select('id, payment_status, paid_date')
      .eq('id', YEEEH_WAITING_SETTLEMENT_ID)
      .single();

    logEntry(`  수정 후:`);
    logEntry(`    payment_status: ${afterSettlement.payment_status}`);
    logEntry(`    paid_date: ${afterSettlement.paid_date}`);
    logEntry(`  ✅ D-1 완료`);
  }

  // 중복 레코드 경고
  const { data: allYeeehSettlements } = await supabase
    .from('inf_settlements')
    .select('id, payment_status, paid_date, created_at')
    .eq('participant_id', YEEEH_PARTICIPANT_ID)
    .order('created_at', { ascending: true });

  logEntry(`  ⚠️ yeeeh__l 정산 레코드 ${allYeeehSettlements.length}건 존재 (중복 가능):`);
  for (const s of allYeeehSettlements) {
    logEntry(`    ${s.id} | ${s.payment_status} | paid_date=${s.paid_date} | created=${s.created_at}`);
  }
  logEntry(`  → 되돌리기: UPDATE inf_settlements SET payment_status='waiting', paid_date=NULL WHERE id='${YEEEH_WAITING_SETTLEMENT_ID}';`);

  // ─── D-2: 하옌 날짜 UTC/KST 분석 ───
  logEntry('');
  logEntry('--- D-2: 하옌 날짜 UTC/KST 분석 ---');

  const HAYEN_ID = 'bac08adb-b772-47ff-9a42-629e737ce735';

  const { data: hayen } = await supabase
    .from('inf_participants')
    .select('draft_received_at, edit_received_at')
    .eq('id', HAYEN_ID)
    .single();

  const draftUTC = hayen.draft_received_at;
  const editUTC = hayen.edit_received_at;

  const toKST = (utc) => {
    if (!utc) return null;
    const d = new Date(utc);
    const kst = new Date(d.getTime() + 9 * 3600000);
    return kst.toISOString().slice(0, 10);
  };

  logEntry(`  DB 원본 (UTC):`);
  logEntry(`    draft_received_at: ${draftUTC}`);
  logEntry(`    edit_received_at: ${editUTC}`);
  logEntry(`  KST 변환:`);
  logEntry(`    기획안 확인일 (KST): ${toKST(draftUTC)}`);
  logEntry(`    가편집본 확인일 (KST): ${toKST(editUTC)}`);
  logEntry(`  ⚠️ 가편집본(${toKST(editUTC)}) < 기획안(${toKST(draftUTC)}) — 순서 위반`);
  logEntry(`  → 날짜 저장 방식: timestamptz, KST 자정 = UTC 전날 15:00`);
  logEntry(`    예: 사용자가 "09/10" 입력 → 2026-09-09T15:00:00+00:00 저장`);
  logEntry(`  → DB의 09/09, 09/08은 UTC date 부분이고, 실제 KST 날짜는 09/10, 09/09`);
  logEntry(`  → 화면의 09/10, 09/09 표시가 정확한 KST 값`);
  logEntry(`  ⏳ 실제 날짜 확인 필요 — Zoey 확인 후 수정`);

  // ─── D-3: 2608 무가시딩 month 수정 ───
  logEntry('');
  logEntry('--- D-3: 2608 무가시딩 month 수정 ---');

  const CAMPAIGN_2608_ID = 'eae2fcdb-6845-49e4-8143-7442d602e470';

  const { data: beforeCamp } = await supabase
    .from('inf_campaigns')
    .select('id, name, month')
    .eq('id', CAMPAIGN_2608_ID)
    .single();

  logEntry(`  수정 전: campaign ${CAMPAIGN_2608_ID}`);
  logEntry(`    name: ${beforeCamp.name}`);
  logEntry(`    month: ${beforeCamp.month}`);

  const { error: e3 } = await supabase
    .from('inf_campaigns')
    .update({ month: '2026-08' })
    .eq('id', CAMPAIGN_2608_ID);

  if (e3) {
    logEntry(`  ❌ 수정 실패: ${e3.message}`);
  } else {
    const { data: afterCamp } = await supabase
      .from('inf_campaigns')
      .select('id, name, month')
      .eq('id', CAMPAIGN_2608_ID)
      .single();

    logEntry(`  수정 후:`);
    logEntry(`    month: ${afterCamp.month}`);
    logEntry(`  ✅ D-3 완료`);
    logEntry(`  → 되돌리기: UPDATE inf_campaigns SET month='2026-09' WHERE id='${CAMPAIGN_2608_ID}';`);
  }

  // ─── 로그 파일 저장 ───
  logEntry('');
  logEntry('=== 수정 완료 ===');

  const logPath = resolve(__dirname, 'fix-data-20260911.log');
  writeFileSync(logPath, log.join('\n') + '\n');
  console.log(`\n로그 저장: ${logPath}`);
}

main().catch(err => {
  logEntry(`FATAL: ${err.message}`);
  const logPath = resolve(__dirname, 'fix-data-20260911.log');
  writeFileSync(logPath, log.join('\n') + '\n');
  process.exit(1);
});
