/**
 * Manual RG Inventory sync script
 * Runs from agent machine (allowed IP) to sync Coupang Rocket Growth inventory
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
    headers: {
      'Content-type': 'application/json;charset=UTF-8',
      Authorization: auth,
    },
  });

  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`HTTP ${resp.status}: ${body.slice(0, 500)}`);
  }
  return resp.json();
}

async function main() {
  console.log('=== RG Inventory Sync ===');

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_KEY,
  );

  // 1. Fetch current RG inventory from Coupang API
  const apiPath = `/v2/providers/rg_open_api/apis/api/v1/vendors/${VENDOR_ID}/rg/inventory/summaries`;
  const resp = await coupangGet(apiPath);
  const items = resp.data || [];
  console.log(`API items: ${items.length} total, filtering HEEDA VIDs...`);

  const now = new Date().toISOString();
  const apiRows = items
    .filter(item => HEEDA_VIDS.has(String(item.vendorItemId)))
    .map(item => ({
      vendor_item_id: String(item.vendorItemId),
      total_orderable_quantity: item.inventoryDetails?.totalOrderableQuantity ?? item.totalOrderableQuantity ?? 0,
      sales_count_last_thirty_days: item.salesCountMap?.SALES_COUNT_LAST_THIRTY_DAYS ?? item.salesCountLastThirtyDays ?? 0,
    }));

  // 2. Get current DB data
  const { data: dbRows } = await supabase
    .from('inventory_coupang')
    .select('vendor_item_id, total_orderable_quantity, sales_count_last_thirty_days, snapshot_at')
    .eq('brand', 'HEEDA');

  const dbMap = new Map((dbRows || []).map(r => [String(r.vendor_item_id), r]));

  // 3. Compare and update
  console.log('\n--- Comparison (API vs DB) ---');
  let updated = 0;
  for (const apiRow of apiRows) {
    const dbRow = dbMap.get(apiRow.vendor_item_id);
    const dbStock = dbRow?.total_orderable_quantity ?? '?';
    const apiStock = apiRow.total_orderable_quantity;
    const changed = !dbRow || dbRow.total_orderable_quantity !== apiStock;
    const marker = changed ? ' <<< CHANGED' : '';

    console.log(`  VID ${apiRow.vendor_item_id}: DB=${dbStock} → API=${apiStock}${marker}`);

    if (changed) {
      const { error } = await supabase
        .from('inventory_coupang')
        .update({
          total_orderable_quantity: apiRow.total_orderable_quantity,
          sales_count_last_thirty_days: apiRow.sales_count_last_thirty_days,
          snapshot_at: now,
        })
        .eq('vendor_item_id', apiRow.vendor_item_id);

      if (error) {
        console.error(`    Update error for ${apiRow.vendor_item_id}: ${error.message}`);
      } else {
        updated++;
      }
    }
  }

  console.log(`\nUpdated ${updated} rows`);

  // 4. Also sync RG orders (last 7 days)
  console.log('\n=== RG Orders Sync (7 days) ===');
  const nowDate = new Date();
  const toDate = new Date(nowDate); toDate.setDate(toDate.getDate() + 1);
  const fromDate = new Date(nowDate); fromDate.setDate(fromDate.getDate() - 7);

  const fmtRG = (d) => {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}${m}${day}`;
  };

  const dateFrom = fmtRG(fromDate);
  const dateTo = fmtRG(toDate);
  console.log(`Period: ${dateFrom} ~ ${dateTo}`);

  const rgApiPath = `/v2/providers/rg_open_api/apis/api/v1/vendors/${VENDOR_ID}/rg/orders`;
  let allRgOrders = [];
  let nextToken = '';

  while (true) {
    const query = { paidDateFrom: dateFrom, paidDateTo: dateTo };
    if (nextToken) query.nextToken = nextToken;
    const rgResp = await coupangGet(rgApiPath, query);
    const orders = rgResp.data || [];
    allRgOrders.push(...orders);
    if (!rgResp.nextToken || orders.length === 0) break;
    nextToken = rgResp.nextToken;
    await new Promise(r => setTimeout(r, 300));
  }

  console.log(`RG orders: ${allRgOrders.length}`);

  const salesRows = [];
  for (const order of allRgOrders) {
    const dateTs = order.orderedAt ?? order.paidAt;
    const kstDate = new Date(dateTs + 9 * 3_600_000);
    const saleDate = kstDate.toISOString().slice(0, 10);

    for (const item of (order.orderItems || [])) {
      if (!HEEDA_VIDS.has(String(item.vendorItemId))) continue;
      const unitPrice = parseFloat(item.unitSalesPrice) || 0;
      const qty = Number(item.salesQuantity) || 1;
      salesRows.push({
        order_id: String(order.orderId),
        vendor_item_id: String(item.vendorItemId),
        sale_type: 'SALE',
        sale_date: saleDate,
        brand: 'HEEDA',
        country: 'KR',
        sale_amount: unitPrice * qty,
        quantity: qty,
        settlement_amount: 0,
        product_name: item.productName || '',
        raw_payload: { source: 'rg_order_api', synced_by: 'manual' },
        updated_at: now,
      });
    }
  }

  console.log(`HEEDA sales rows: ${salesRows.length}`);

  if (salesRows.length > 0) {
    let inserted = 0;
    for (let i = 0; i < salesRows.length; i += 100) {
      const batch = salesRows.slice(i, i + 100);
      const { error } = await supabase
        .from('sales_coupang')
        .upsert(batch, { onConflict: 'order_id,vendor_item_id,sale_type', ignoreDuplicates: false });
      if (error) {
        console.error(`  Sales upsert error: ${error.message}`);
      } else {
        inserted += batch.length;
      }
    }
    console.log(`Upserted ${inserted} sales rows`);
  }

  // 5. Also sync Seller Orders (판매자배송)
  console.log('\n=== Seller Orders Sync (7 days) ===');
  const fmtSeller = (d) => {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const sellerApiPath = `/v2/providers/openapi/apis/api/v4/vendors/${VENDOR_ID}/ordersheets`;
  const statuses = ['ACCEPT', 'INSTRUCT', 'DEPARTURE', 'FINAL_DELIVERY'];
  const seen = new Set();
  const sellerOrders = [];

  for (const status of statuses) {
    let sNextToken = '';
    while (true) {
      const query = {
        createdAtFrom: fmtSeller(fromDate),
        createdAtTo: fmtSeller(toDate),
        status,
        maxPerPage: '50',
      };
      if (sNextToken) query.nextToken = sNextToken;
      const sResp = await coupangGet(sellerApiPath, query);
      const orders = sResp.data || [];
      for (const o of orders) {
        const key = String(o.orderId);
        if (!seen.has(key)) { seen.add(key); sellerOrders.push(o); }
      }
      if (!sResp.nextToken || orders.length === 0) break;
      sNextToken = sResp.nextToken;
      await new Promise(r => setTimeout(r, 300));
    }
    await new Promise(r => setTimeout(r, 300));
  }

  console.log(`Seller orders: ${sellerOrders.length}`);

  const sellerSalesRows = [];
  for (const order of sellerOrders) {
    const saleDate = order.orderedAt ? order.orderedAt.slice(0, 10) : new Date().toISOString().slice(0, 10);
    for (const item of (order.orderItems || [])) {
      if (item.canceled) continue;
      if (!HEEDA_VIDS.has(String(item.vendorItemId))) continue;
      const unitPrice = parseFloat(item.orderPrice) || 0;
      const qty = Number(item.shippingCount) || 1;
      sellerSalesRows.push({
        order_id: String(order.orderId),
        vendor_item_id: String(item.vendorItemId),
        sale_type: 'SALE',
        sale_date: saleDate,
        brand: 'HEEDA',
        country: 'KR',
        sale_amount: unitPrice * qty,
        quantity: qty,
        settlement_amount: 0,
        product_name: item.sellerProductName || '',
        raw_payload: { source: 'seller_order_api', synced_by: 'manual' },
        updated_at: now,
      });
    }
  }

  console.log(`HEEDA seller sales rows: ${sellerSalesRows.length}`);

  if (sellerSalesRows.length > 0) {
    let inserted = 0;
    for (let i = 0; i < sellerSalesRows.length; i += 100) {
      const batch = sellerSalesRows.slice(i, i + 100);
      const { error } = await supabase
        .from('sales_coupang')
        .upsert(batch, { onConflict: 'order_id,vendor_item_id,sale_type', ignoreDuplicates: false });
      if (error) {
        console.error(`  Seller upsert error: ${error.message}`);
      } else {
        inserted += batch.length;
      }
    }
    console.log(`Upserted ${inserted} seller sales rows`);
  }

  console.log('\n=== All Syncs Complete ===');
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
