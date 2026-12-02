#!/usr/bin/env node
/**
 * Migration runner — executes SQL statements one by one via Supabase REST API
 * Uses individual table operations where raw SQL isn't possible
 */
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://chvxkfvimnqmmzsnyqrx.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;

if (!SUPABASE_KEY) {
  console.error('SUPABASE_SERVICE_KEY not set');
  process.exit(1);
}

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });

async function testColumn(table, column) {
  const { error } = await sb.from(table).select(column).limit(1);
  return !error || !error.message.includes(column);
}

async function run() {
  console.log('=== HEEDA Migration v8 ===\n');

  // Step 1: Test which columns need adding
  const checks = [
    ['inf_participants', 'is_archived'],
    ['inf_participants', 'collab_type'],
    ['inf_participants', 'identity_doc_file_path'],
    ['inf_participants', 'planned_payment_date'],
    ['inf_settlements', 'income_tax_amount'],
    ['inf_settlements', 'local_tax_amount'],
    ['inf_settlements', 'actual_paid_date'],
    ['inf_settlements', 'revision_message'],
  ];

  const missing = [];
  for (const [table, col] of checks) {
    const exists = await testColumn(table, col);
    console.log(`  ${table}.${col}: ${exists ? '✓ exists' : '✗ MISSING'}`);
    if (!exists) missing.push(`${table}.${col}`);
  }

  if (missing.length > 0) {
    console.log(`\n⚠ ${missing.length} columns need to be added via Supabase Dashboard SQL Editor.`);
    console.log('\nRun this SQL in Supabase Dashboard → SQL Editor:\n');
    console.log('--- Copy below ---');
    const fs = require('fs');
    const sql = fs.readFileSync(__dirname + '/migration-v8-settlement-redesign.sql', 'utf8');
    console.log(sql);
    console.log('--- End ---');
    console.log('\nAfter running the SQL, re-run this script to verify and backfill data.');
    return false;
  }

  console.log('\n✓ All columns exist. Running data backfill...\n');

  // Step 2: Backfill tax breakdown for existing settlements
  const { data: settlements } = await sb.from('inf_settlements').select('id, gross_amount, tax_type, income_tax_amount, net_amount');

  let backfilled = 0;
  for (const s of (settlements || [])) {
    if (s.income_tax_amount !== null && s.income_tax_amount !== undefined) continue;

    let incomeTax = 0, localTax = 0;
    if (s.tax_type === 'business_income') {
      incomeTax = Math.floor(s.gross_amount * 0.03);
      localTax = Math.floor(incomeTax * 0.1);
    }

    const netAmount = s.gross_amount - incomeTax - localTax;
    const { error } = await sb.from('inf_settlements').update({
      income_tax_amount: incomeTax,
      local_tax_amount: localTax,
      net_amount: s.tax_type === 'business_income' ? netAmount : s.net_amount,
    }).eq('id', s.id);

    if (error) {
      console.error(`  Settlement ${s.id} backfill failed: ${error.message}`);
    } else {
      console.log(`  Settlement ${s.id}: incomeTax=${incomeTax}, localTax=${localTax}, net=${netAmount}`);
      backfilled++;
    }
  }
  console.log(`  Backfilled ${backfilled} settlements\n`);

  // Step 3: Backfill collab_type from campaigns
  const { data: participants } = await sb.from('inf_participants')
    .select('id, campaign_id, collab_type, inf_campaigns(collab_type)')
    .is('collab_type', null);

  let collabFilled = 0;
  for (const p of (participants || [])) {
    const campCollab = p.inf_campaigns?.collab_type;
    if (!campCollab) continue;

    const { error } = await sb.from('inf_participants')
      .update({ collab_type: campCollab })
      .eq('id', p.id);

    if (error) {
      console.error(`  Participant ${p.id} collab_type fill failed: ${error.message}`);
    } else {
      console.log(`  Participant ${p.id}: collab_type=${campCollab}`);
      collabFilled++;
    }
  }
  console.log(`  Backfilled ${collabFilled} participant collab_types\n`);

  // Step 4: Verify
  console.log('=== Verification ===');
  const { data: allS } = await sb.from('inf_settlements').select('id, gross_amount, income_tax_amount, local_tax_amount, net_amount, tax_type');
  for (const s of (allS || [])) {
    const expected = s.tax_type === 'business_income'
      ? { it: Math.floor(s.gross_amount * 0.03), lt: Math.floor(Math.floor(s.gross_amount * 0.03) * 0.1) }
      : { it: 0, lt: 0 };
    const expectedNet = s.gross_amount - expected.it - expected.lt;
    const match = s.income_tax_amount === expected.it && s.local_tax_amount === expected.lt;
    console.log(`  ${s.id}: gross=${s.gross_amount}, incomeTax=${s.income_tax_amount}(expect ${expected.it}), localTax=${s.local_tax_amount}(expect ${expected.lt}), net=${s.net_amount}(expect ${expectedNet}) ${match ? '✓' : '✗ MISMATCH'}`);
  }

  const { data: allP } = await sb.from('inf_participants').select('id, name, collab_type');
  console.log('\n  Participant collab_types:');
  for (const p of (allP || [])) {
    console.log(`  ${p.name}: collab_type=${p.collab_type || 'NULL'}`);
  }

  console.log('\n✓ Migration verification complete.');
  return true;
}

run().then(ok => {
  if (!ok) process.exit(1);
}).catch(e => {
  console.error(e);
  process.exit(1);
});
