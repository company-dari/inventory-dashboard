/**
 * Full month sync: RG orders only
 * HEEDA products are all Rocket Growth — Seller/Revenue History APIs cause duplicates
 */
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { config } from 'dotenv';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, '../.env.local') });

const VENDOR_ID = process.env.COUPANG_VENDOR_ID;
const ACCESS_KEY = process.env.COUPANG_ACCESS_KEY;
const SECRET_KEY = process.env.COUPANG_SECRET_KEY;
const BASE_URL = 'https://api-gateway.coupang.com';

const HEEDA_VIDS = new Set([
  '90554556327', '90621781347', '94426583769',
  '93924698351', '93924698352', '91329716230',
  '91007861343', '92197095172', '91007763848',
  '93943745189', '91541164600', '93943745188', '91541180389',
  '93993063704',
  '91329549543', '94749674229', '92815810724', '94159094137',
]);

function signedDateUTC() {
  const now = new Date();
  const y = String(now.getUTCFullYear()).slice(2);
  const mo = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const h = String(now.getUTCHours()).padStart(2, '0');
  const mi = String(now.getUTCMinutes()).padStart(2, '0');
  const s = String(now.getUTCSeconds()).padStart(2, '0');
  return `${y}${mo}${d}T${h}${mi}${s}Z`;
}

function authHeader(method, apiPath, queryString = '') {
  const sd = signedDateUTC();
  const message = sd + method + apiPath + queryString;
  const signature = crypto.createHmac('sha256', SECRET_KEY).update(message).digest('hex');
  return `CEA algorithm=HmacSHA256, access-key=${ACCESS_KEY}, signed-date=${sd}, signature=${signature}`;
}

async function coupangGet(apiPath, query = {}) {
  const qs = new URLSearchParams(query).toString();
  const url = `${BASE_URL}${apiPath}${qs ? '?' + qs : ''}`;
  const auth = authHeader('GET', apiPath, qs);
  const resp = await fetch(url, {
    method: 'GET',
    headers: { 'Content-type': 'application/json;charset=UTF-8', Authorization: auth },
  });
  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`HTTP ${resp.status}: ${body.slice(0, 500)}`);
  }
  return resp.json();
}

function detectBrand(vid, name) {
  if (HEEDA_VIDS.has(String(vid))) return 'HEEDA';
  const lower = (name || '').toLowerCase();
  if (lower.includes('희다') || lower.includes('heeda') || lower.includes('클렌징밤') ||
      lower.includes('클렌징폼') || lower.includes('세럼')) return 'HEEDA';
  return 'OTHER';
}

async function main() {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  const now = new Date().toISOString();

  // Date range: current month start ~ tomorrow (to capture today's orders)
  const kstNow = new Date(Date.now() + 9 * 3_600_000);
  const monthStart = kstNow.toISOString().slice(0, 8) + '01';
  const tomorrow = new Date(kstNow);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

  const FROM = monthStart.replace(/-/g, '');
  const TO = tomorrow.toISOString().slice(0, 10).replace(/-/g, '');

  console.log(`=== RG Orders (${monthStart} ~ ${tomorrow.toISOString().slice(0, 10)}) ===`);
  const rgApiPath = `/v2/providers/rg_open_api/apis/api/v1/vendors/${VENDOR_ID}/rg/orders`;
  const allRgOrders = [];
  let nextToken = '';
  while (true) {
    const query = { paidDateFrom: FROM, paidDateTo: TO };
    if (nextToken) query.nextToken = nextToken;
    const resp = await coupangGet(rgApiPath, query);
    const orders = resp.data || [];
    allRgOrders.push(...orders);
    if (!resp.nextToken || orders.length === 0) break;
    nextToken = resp.nextToken;
    await new Promise(r => setTimeout(r, 300));
  }
  console.log(`  Total RG orders: ${allRgOrders.length}`);

  const rgSalesRows = [];
  for (const order of allRgOrders) {
    const dateTs = order.orderedAt ?? order.paidAt;
    const kstDate = new Date(dateTs + 9 * 3_600_000);
    const saleDate = kstDate.toISOString().slice(0, 10);
    for (const item of (order.orderItems || [])) {
      const vid = String(item.vendorItemId);
      if (detectBrand(vid, item.productName) !== 'HEEDA') continue;
      const unitPrice = parseFloat(item.unitSalesPrice) || 0;
      const qty = Number(item.salesQuantity) || 1;
      rgSalesRows.push({
        order_id: String(order.orderId), vendor_item_id: vid,
        sale_type: 'SALE', sale_date: saleDate, brand: 'HEEDA', country: 'KR',
        sale_amount: unitPrice * qty, quantity: qty, settlement_amount: 0,
        product_name: item.productName || '',
        raw_payload: { source: 'rg_order_api', synced_by: 'manual_full' },
        updated_at: now,
      });
    }
  }
  console.log(`  HEEDA RG sales rows: ${rgSalesRows.length}`);

  // Upsert
  console.log(`\n=== Upserting ${rgSalesRows.length} rows ===`);
  let inserted = 0;
  for (let i = 0; i < rgSalesRows.length; i += 100) {
    const batch = rgSalesRows.slice(i, i + 100);
    const { error } = await supabase.from('sales_coupang')
      .upsert(batch, { onConflict: 'order_id,vendor_item_id,sale_type', ignoreDuplicates: false });
    if (error) console.error(`  Error: ${error.message}`);
    else inserted += batch.length;
  }
  console.log(`  Upserted: ${inserted}`);

  // Final summary
  const { data: finalRows } = await supabase.from('sales_coupang')
    .select('order_id, sale_amount, sale_type, sale_date')
    .eq('brand', 'HEEDA').eq('country', 'KR')
    .gte('sale_date', monthStart).lte('sale_date', kstNow.toISOString().slice(0, 10));

  const fd = finalRows || [];
  const sales = fd.filter(r => r.sale_type === 'SALE');
  const totalSale = sales.reduce((s, r) => s + (r.sale_amount || 0), 0);
  const orders = new Set(sales.map(r => r.order_id)).size;

  console.log(`\n=== Final: ${monthStart} ~ ${kstNow.toISOString().slice(0, 10)} ===`);
  console.log(`  ${sales.length} rows, ${orders} orders = ${totalSale.toLocaleString()}원`);

  const dm = new Map();
  for (const r of sales) {
    if (!dm.has(r.sale_date)) dm.set(r.sale_date, { s: 0, o: new Set() });
    const d = dm.get(r.sale_date);
    d.s += r.sale_amount || 0;
    d.o.add(r.order_id);
  }
  console.log('\n  Date       | Sales        | Orders');
  console.log('  ' + '-'.repeat(40));
  for (const [date, d] of [...dm.entries()].sort()) {
    console.log(`  ${date} | ${String(d.s.toLocaleString()).padStart(12)} | ${d.o.size}`);
  }
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
