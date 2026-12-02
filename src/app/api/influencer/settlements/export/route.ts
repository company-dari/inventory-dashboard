import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-server';
import { requireAdmin } from '@/lib/auth';
import { decrypt } from '@/lib/encryption';

export async function POST(req: NextRequest) {
  const user = await requireAdmin();
  const { settlement_ids } = await req.json();

  // Fetch settlements with full participant data
  let query = supabaseAdmin
    .from('inf_settlements')
    .select(`
      *,
      inf_participants(
        id, name, display_name, bank_name, bank_holder, business_name,
        ssn_enc, bank_account_enc, business_reg_enc, real_name_enc,
        campaign_id, identity_doc_file_path,
        inf_campaigns(name)
      )
    `)
    .order('created_at', { ascending: false });

  if (settlement_ids && settlement_ids.length > 0) {
    query = query.in('id', settlement_ids);
  }

  const { data: settlements, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!settlements || settlements.length === 0) {
    return NextResponse.json({ error: '내보낼 데이터가 없습니다.' }, { status: 400 });
  }

  // Identity doc check via Storage (batch)
  const uniquePids = [...new Set(
    settlements.map((s: any) => s.inf_participants?.id).filter(Boolean) as string[]
  )];
  const idDocMap = new Map<string, boolean>();
  await Promise.all(
    uniquePids.map(async (pid) => {
      try {
        const { data: files } = await supabaseAdmin.storage
          .from('settlement-docs')
          .list(pid, { limit: 20 });
        idDocMap.set(pid, (files ?? []).some(f => f.name.startsWith('identity_doc')));
      } catch {
        idDocMap.set(pid, false);
      }
    })
  );

  // Build Excel with xlsx-populate
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const XlsxPopulate = require('xlsx-populate');
  const workbook = await XlsxPopulate.fromBlankAsync();
  const sheet = workbook.sheet(0).name('지급명세');

  // ── Headers ──
  const headers = [
    'No', '구분', '성함', '주민 or 사업자번호', '은행', '계좌번호',
    '예금주', '원금액', '소득세', '지방소득세', '실지급액', '비고',
  ];
  headers.forEach((h, i) => {
    sheet.cell(1, i + 1).value(h).style({
      bold: true,
      fill: 'E2E8F0',
      horizontalAlignment: 'center',
      verticalAlignment: 'center',
      border: { bottom: { style: 'thin', color: 'CCCCCC' } },
    });
  });

  // Freeze header row
  sheet.freezePanes(0, 1);

  // ── Data rows ──
  let totalGross = 0;
  let totalIncomeTax = 0;
  let totalLocalTax = 0;
  let totalNet = 0;

  for (let i = 0; i < settlements.length; i++) {
    const s = settlements[i] as any;
    const p = s.inf_participants;
    const row = i + 2;

    // Decrypt fields
    let realName = '';
    try { if (p?.real_name_enc) realName = decrypt(p.real_name_enc); } catch { /* no data */ }
    if (!realName) realName = p?.display_name || p?.name || '';

    let bankAccount = '';
    try { if (p?.bank_account_enc) bankAccount = decrypt(p.bank_account_enc); } catch { /* no data */ }

    const taxType: string = s.tax_type || 'business_income';
    const isBusiness = ['tax_invoice', 'tax_exempt_invoice', 'simplified_business'].includes(taxType);

    let taxLabel = '사업소득';
    if (taxType === 'other_income') taxLabel = '기타소득';
    else if (isBusiness) taxLabel = '사업자';

    // SSN or Business Registration Number
    let ssnOrBizReg = '';
    if (isBusiness) {
      try { if (p?.business_reg_enc) ssnOrBizReg = decrypt(p.business_reg_enc); } catch { /* no data */ }
    } else {
      try { if (p?.ssn_enc) ssnOrBizReg = decrypt(p.ssn_enc); } catch { /* no data */ }
    }

    const gross = Number(s.gross_amount) || 0;
    // Use stored values to match screen exactly
    const incomeTax = isBusiness ? null : (Number(s.income_tax_amount) || 0);
    const localTax = isBusiness ? null : (Number(s.local_tax_amount) || 0);
    const net = Number(s.net_amount) || gross;

    // Notes
    const notes: string[] = [];
    const bankHolder = p?.bank_holder || '';
    if (bankHolder && realName && bankHolder !== realName) notes.push('예금주 불일치');
    if (!idDocMap.get(p?.id)) notes.push('신분증 미제출');
    if (isBusiness) notes.push('세금계산서');

    // Set cell values (12 columns — no campaign column)
    sheet.cell(row, 1).value(i + 1);
    sheet.cell(row, 2).value(taxLabel);
    sheet.cell(row, 3).value(realName);
    sheet.cell(row, 4).value(ssnOrBizReg).style({ numberFormat: '@' });
    sheet.cell(row, 5).value(p?.bank_name || '');
    sheet.cell(row, 6).value(bankAccount).style({ numberFormat: '@' });
    sheet.cell(row, 7).value(bankHolder);
    sheet.cell(row, 8).value(gross).style({ numberFormat: '#,##0' });

    if (isBusiness) {
      sheet.cell(row, 9).value('—');
      sheet.cell(row, 10).value('—');
    } else {
      sheet.cell(row, 9).value(incomeTax).style({ numberFormat: '#,##0' });
      sheet.cell(row, 10).value(localTax).style({ numberFormat: '#,##0' });
    }

    sheet.cell(row, 11).value(net).style({ numberFormat: '#,##0' });
    sheet.cell(row, 12).value(notes.join(', '));

    // Highlight 예금주 불일치 rows
    if (notes.includes('예금주 불일치')) {
      for (let c = 1; c <= 12; c++) {
        sheet.cell(row, c).style({ fill: 'FBF1E3' });
      }
    }

    totalGross += gross;
    if (incomeTax !== null) totalIncomeTax += incomeTax;
    if (localTax !== null) totalLocalTax += localTax;
    totalNet += net;
  }

  // ── Totals row ──
  const totalRow = settlements.length + 2;
  sheet.cell(totalRow, 2).value(`합계 (${settlements.length}명)`).style({ bold: true });
  sheet.cell(totalRow, 8).value(totalGross).style({ bold: true, numberFormat: '#,##0' });
  sheet.cell(totalRow, 9).value(totalIncomeTax).style({ bold: true, numberFormat: '#,##0' });
  sheet.cell(totalRow, 10).value(totalLocalTax).style({ bold: true, numberFormat: '#,##0' });
  sheet.cell(totalRow, 11).value(totalNet).style({ bold: true, numberFormat: '#,##0' });
  for (let c = 8; c <= 11; c++) {
    sheet.cell(totalRow, c).style({ border: { top: { style: 'thin', color: '333333' } } });
  }

  // Column widths (12 columns)
  const colWidths = [5, 10, 12, 18, 10, 20, 10, 12, 12, 12, 12, 22];
  colWidths.forEach((w, i) => sheet.column(i + 1).width(w));

  // ── Output (no password) ──
  const buffer: Buffer = Buffer.from(await workbook.outputAsync());

  // File name: 정산_{YYMM}_{n}건.xlsx
  const now = new Date();
  const yymm = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const filename = `정산_${yymm}_${settlements.length}건.xlsx`;

  // Log download (fire-and-forget — log failure must not block download)
  const logEntries = settlements
    .filter((s: any) => s.id)
    .map((s: any) => ({
      settlement_id: s.id,
      user_id: user.id,
      action: `export_${settlements.length}건`,
    }));
  if (logEntries.length > 0) {
    supabaseAdmin.from('inf_settlement_doc_access').insert(logEntries)
      .then(() => {}, (err: any) => console.error('[export] log insert failed:', err?.message));
  }

  // Return file
  const respHeaders = new Headers();
  respHeaders.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  respHeaders.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  respHeaders.set('Access-Control-Expose-Headers', 'Content-Disposition');

  return new NextResponse(new Uint8Array(buffer), { status: 200, headers: respHeaders });
}
