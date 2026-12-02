import { createClient } from '@supabase/supabase-js';
import { config } from 'dotenv';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env.local') });

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_KEY');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

const today = new Date().toISOString().slice(0, 10);
const backupDir = resolve(__dirname, '../backups', today);
mkdirSync(backupDir, { recursive: true });

// Tables to back up, with fallback names
const tables = [
  { primary: 'inf_participants' },
  { primary: 'inf_settlements', fallback: 'campaign_settlements' },
  { primary: 'inf_consents' },
  { primary: 'inf_campaigns', fallback: 'campaigns' },
  { primary: 'inf_submissions' },
  { primary: 'inf_settings' },
];

async function fetchAll(tableName) {
  // Supabase default limit is 1000; paginate to get all rows
  const PAGE_SIZE = 1000;
  let allRows = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from(tableName)
      .select('*')
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    allRows = allRows.concat(data);
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return allRows;
}

console.log(`\nBackup started — target directory: ${backupDir}\n`);

const results = [];

for (const { primary, fallback } of tables) {
  let usedName = primary;
  let rows;
  try {
    rows = await fetchAll(primary);
  } catch (err) {
    if (fallback) {
      console.log(`  [info] "${primary}" failed (${err.message}), trying fallback "${fallback}"...`);
      usedName = fallback;
      try {
        rows = await fetchAll(fallback);
      } catch (err2) {
        console.log(`  [skip] "${fallback}" also failed: ${err2.message}`);
        results.push({ table: `${primary} / ${fallback}`, rows: 0, status: 'NOT FOUND' });
        continue;
      }
    } else {
      console.log(`  [skip] "${primary}" failed: ${err.message}`);
      results.push({ table: primary, rows: 0, status: 'NOT FOUND' });
      continue;
    }
  }

  const filePath = resolve(backupDir, `${usedName}.json`);
  writeFileSync(filePath, JSON.stringify(rows, null, 2), 'utf-8');
  results.push({ table: usedName, rows: rows.length, status: 'OK' });
  console.log(`  [done] ${usedName}: ${rows.length} rows`);
}

console.log('\n--- Summary ---');
console.log('Table'.padEnd(30) + 'Rows'.padStart(8) + '  Status');
console.log('-'.repeat(48));
for (const r of results) {
  console.log(r.table.padEnd(30) + String(r.rows).padStart(8) + '  ' + r.status);
}
console.log(`\nBackup saved to: ${backupDir}\n`);
