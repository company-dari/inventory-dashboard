import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-server';
import { requireAdmin } from '@/lib/auth';
import JSZip from 'jszip';

function makeDownloadName(participantName: string, date: string | null, ext: string): string {
  const d = date ? new Date(date) : new Date();
  const yymm = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  return `${yymm}_${participantName}_신분증.${ext}`;
}

function isTableMissingError(msg?: string): boolean {
  if (!msg) return false;
  return msg.includes('does not exist')
    || msg.includes('Could not find')
    || msg.includes('PGRST');
}

export async function POST(req: NextRequest) {
  const user = await requireAdmin();
  const body = await req.json();
  const { settlement_ids } = body;

  if (!Array.isArray(settlement_ids) || settlement_ids.length === 0) {
    return NextResponse.json({ error: 'settlement_ids required' }, { status: 400 });
  }

  const { data: rows, error } = await supabaseAdmin
    .from('inf_settlements')
    .select(`
      id, created_at, participant_id,
      inf_participants(id, name, display_name)
    `)
    .in('id', settlement_ids);

  if (error) {
    console.error('[docs bulk] query error', error.message);
    return NextResponse.json({ error: '조회 실패' }, { status: 500 });
  }

  // Batch Storage check: list files for each unique participant
  const uniquePids = [...new Set((rows ?? []).map(r => (r.inf_participants as any)?.id ?? r.participant_id).filter(Boolean))];
  const storageMap = new Map<string, string>();
  await Promise.all(
    uniquePids.map(async (pid: string) => {
      const { data: files } = await supabaseAdmin.storage
        .from('settlement-docs')
        .list(pid, { limit: 20 });
      const match = (files ?? []).find(f => f.name.startsWith('identity_doc'));
      if (match) storageMap.set(pid, `${pid}/${match.name}`);
    })
  );

  const zip = new JSZip();
  const usedNames = new Set<string>();
  const downloadLogs: { settlement_id: string; user_id: string; action: string }[] = [];
  let downloaded = 0;
  let skipped = 0;

  for (const row of rows ?? []) {
    const p = row.inf_participants as any;
    const pid = p?.id ?? row.participant_id;
    const filePath = storageMap.get(pid);

    if (!filePath) {
      skipped++;
      continue;
    }

    const { data: fileData, error: dlError } = await supabaseAdmin.storage
      .from('settlement-docs')
      .download(filePath);

    if (dlError || !fileData) {
      skipped++;
      continue;
    }

    const ext = filePath.split('.').pop() || 'jpg';
    const pName = p?.name || p?.display_name || 'unknown';
    let filename = makeDownloadName(pName, row.created_at, ext);

    if (usedNames.has(filename)) {
      let suffix = 2;
      const base = filename.replace(`.${ext}`, '');
      while (usedNames.has(`${base}_${suffix}.${ext}`)) suffix++;
      filename = `${base}_${suffix}.${ext}`;
    }
    usedNames.add(filename);

    const buf = await fileData.arrayBuffer();
    zip.file(filename, buf);
    downloaded++;

    downloadLogs.push({
      settlement_id: row.id,
      user_id: user.id,
      action: 'download',
    });
  }

  const total = (rows ?? []).length;

  if (downloadLogs.length > 0) {
    const { error: logError } = await supabaseAdmin
      .from('inf_settlement_doc_access')
      .insert(downloadLogs);

    if (logError && !isTableMissingError(logError.message)) {
      console.error('[docs bulk] access log failed', logError.message);
      return NextResponse.json({ error: '접근 로그 기록 실패' }, { status: 500 });
    }
  }

  if (downloaded === 0) {
    return NextResponse.json({ error: '다운로드할 신분증이 없습니다.', total, downloaded: 0, skipped }, { status: 400 });
  }

  const zipBuffer = await zip.generateAsync({ type: 'uint8array' });

  const now = new Date();
  const yyyymm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const zipFilename = `정산신분증_${yyyymm}_${downloaded}건.zip`;

  return new NextResponse(zipBuffer as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(zipFilename)}`,
      'Cache-Control': 'no-store',
      'X-Download-Summary': JSON.stringify({ total, downloaded, skipped }),
    },
  });
}
