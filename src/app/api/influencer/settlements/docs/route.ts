import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-server';
import { requireAdmin } from '@/lib/auth';
// @ts-expect-error no types for piexifjs
import piexif from 'piexifjs';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
const NO_STORE = { 'Cache-Control': 'no-store' };

function stripExif(buffer: Buffer<ArrayBuffer>, mimeType: string): Buffer<ArrayBuffer> {
  if (mimeType !== 'image/jpeg') return buffer;
  try {
    return Buffer.from(piexif.remove(buffer.toString('binary')), 'binary');
  } catch {
    return buffer;
  }
}

const DOC_LABELS: Record<string, string> = {
  identity_doc: '신분증',
  biz_reg_cert: '사업자등록증',
  bank_book_copy: '통장사본',
};

function makeDownloadName(participantName: string, date: string | null, ext: string, docType = 'identity_doc'): string {
  const d = date ? new Date(date) : new Date();
  const yymm = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  const label = DOC_LABELS[docType] || '서류';
  return `${yymm}_${participantName}_${label}.${ext}`;
}

/* ── 경로 단일 함수: 폴더 list 기반 ─────────────────── */

async function getDocPath(participantId: string, prefix: string): Promise<string | null> {
  const { data: files } = await supabaseAdmin.storage
    .from('settlement-docs')
    .list(participantId, { limit: 30 });
  const match = (files ?? []).find(f => f.name.startsWith(prefix));
  return match ? `${participantId}/${match.name}` : null;
}

async function getIdDocPath(participantId: string): Promise<string | null> {
  return getDocPath(participantId, 'identity_doc');
}

/* ── logAccess (pre-migration safe) ──────────────── */

function isTableMissingError(msg?: string): boolean {
  if (!msg) return false;
  return msg.includes('does not exist')
    || msg.includes('Could not find')
    || msg.includes('PGRST');
}

async function logAccess(settlementId: string, userId: string, action: string) {
  const result = await supabaseAdmin.from('inf_settlement_doc_access').insert({
    settlement_id: settlementId,
    user_id: userId,
    action,
  });
  return result;
}

/* ── GET: signed URL for view / download ────────────── */

export async function GET(req: NextRequest) {
  const user = await requireAdmin();
  const settlementId = req.nextUrl.searchParams.get('settlement_id');
  const disposition = req.nextUrl.searchParams.get('disposition') || 'inline';
  const docType = req.nextUrl.searchParams.get('doc_type') || 'identity_doc';

  if (!settlementId) {
    return NextResponse.json({ error: 'settlement_id required' }, { status: 400 });
  }

  const { data: s } = await supabaseAdmin
    .from('inf_settlements')
    .select('id, participant_id, created_at')
    .eq('id', settlementId)
    .single();

  if (!s) {
    return NextResponse.json({ error: 'settlement not found' }, { status: 404 });
  }

  // Resolve file path based on doc_type
  const docPrefix = docType === 'biz_reg_cert' ? 'biz_reg_cert'
    : docType === 'bank_book_copy' ? 'bank_book_copy'
    : 'identity_doc';
  const filePath = await getDocPath(s.participant_id, docPrefix);

  if (!filePath) {
    return NextResponse.json({ url: null }, { headers: NO_STORE });
  }

  const { data: signed } = await supabaseAdmin.storage
    .from('settlement-docs')
    .createSignedUrl(filePath, 300);

  if (!signed?.signedUrl) {
    return NextResponse.json({ url: null }, { headers: NO_STORE });
  }

  const ext = filePath.split('.').pop() || 'jpg';
  const { data: p } = await supabaseAdmin
    .from('inf_participants')
    .select('name, display_name')
    .eq('id', s.participant_id)
    .single();
  const pName = p?.name || p?.display_name || 'unknown';
  const filename = makeDownloadName(pName, s.created_at, ext, docType);

  // Log access — await required for view/download; skip if table missing
  const action = disposition === 'attachment' ? 'download' : 'view';
  const logResult = await logAccess(settlementId, user.id, action);
  if (logResult.error && !isTableMissingError(logResult.error.message)) {
    console.error('[docs GET] access log failed', logResult.error.message);
    return NextResponse.json({ error: '접근 로그 기록 실패' }, { status: 500 });
  }

  return NextResponse.json({ url: signed.signedUrl, filename }, { headers: NO_STORE });
}

/* ── POST: upload file ──────────────────────────────── */

export async function POST(req: NextRequest) {
  const user = await requireAdmin();
  const formData = await req.formData();
  const file = formData.get('file') as File | null;
  const settlementId = formData.get('settlement_id') as string | null;

  if (!file || !settlementId) {
    return NextResponse.json({ error: 'file and settlement_id required' }, { status: 400 });
  }

  if (!ALLOWED_TYPES.includes(file.type)) {
    return NextResponse.json({ error: 'JPG, PNG, PDF 파일만 업로드 가능합니다.' }, { status: 400 });
  }

  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json({ error: '파일 크기는 10MB 이하만 가능합니다.' }, { status: 400 });
  }

  const { data: s } = await supabaseAdmin
    .from('inf_settlements')
    .select('participant_id')
    .eq('id', settlementId)
    .single();

  if (!s) {
    return NextResponse.json({ error: 'settlement not found' }, { status: 404 });
  }

  // Remove existing identity_doc files (different extension) before upload
  const oldPath = await getIdDocPath(s.participant_id);

  let buffer = Buffer.from(await file.arrayBuffer());
  buffer = stripExif(buffer, file.type);

  const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase();
  const storagePath = `${s.participant_id}/identity_doc.${ext}`;

  if (oldPath && oldPath !== storagePath) {
    await supabaseAdmin.storage.from('settlement-docs').remove([oldPath]);
  }

  const { error: uploadError } = await supabaseAdmin.storage
    .from('settlement-docs')
    .upload(storagePath, buffer, { contentType: file.type, upsert: true });

  if (uploadError) {
    console.error('[docs POST] upload error', uploadError.message);
    return NextResponse.json({ error: '파일 업로드에 실패했습니다.' }, { status: 500 });
  }

  // Verify upload — list to confirm file exists
  const verified = await getIdDocPath(s.participant_id);
  if (!verified) {
    console.error('[docs POST] upload verification failed — file not found after upload');
    return NextResponse.json({ error: '업로드 확인 실패 — 파일이 저장되지 않았습니다.' }, { status: 500 });
  }

  await supabaseAdmin
    .from('inf_participants')
    .update({ identity_doc_file_path: verified })
    .eq('id', s.participant_id);

  // Log — fire-and-forget for upload
  logAccess(settlementId, user.id, 'upload');

  return NextResponse.json({ success: true, path: verified }, { headers: NO_STORE });
}

/* ── PUT: replace file ──────────────────────────────── */

export async function PUT(req: NextRequest) {
  const user = await requireAdmin();
  const formData = await req.formData();
  const file = formData.get('file') as File | null;
  const settlementId = formData.get('settlement_id') as string | null;

  if (!file || !settlementId) {
    return NextResponse.json({ error: 'file and settlement_id required' }, { status: 400 });
  }

  if (!ALLOWED_TYPES.includes(file.type)) {
    return NextResponse.json({ error: 'JPG, PNG, PDF 파일만 업로드 가능합니다.' }, { status: 400 });
  }

  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json({ error: '파일 크기는 10MB 이하만 가능합니다.' }, { status: 400 });
  }

  const { data: s } = await supabaseAdmin
    .from('inf_settlements')
    .select('participant_id')
    .eq('id', settlementId)
    .single();

  if (!s) {
    return NextResponse.json({ error: 'settlement not found' }, { status: 404 });
  }

  const oldPath = await getIdDocPath(s.participant_id);

  const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase();
  const newPath = `${s.participant_id}/identity_doc.${ext}`;

  if (oldPath && oldPath !== newPath) {
    await supabaseAdmin.storage.from('settlement-docs').remove([oldPath]);
  }

  let buffer = Buffer.from(await file.arrayBuffer());
  buffer = stripExif(buffer, file.type);

  const { error: uploadError } = await supabaseAdmin.storage
    .from('settlement-docs')
    .upload(newPath, buffer, { contentType: file.type, upsert: true });

  if (uploadError) {
    console.error('[docs PUT] upload error', uploadError.message);
    return NextResponse.json({ error: '파일 업로드에 실패했습니다.' }, { status: 500 });
  }

  // Verify upload
  const verified = await getIdDocPath(s.participant_id);
  if (!verified) {
    console.error('[docs PUT] upload verification failed');
    return NextResponse.json({ error: '업로드 확인 실패' }, { status: 500 });
  }

  await supabaseAdmin
    .from('inf_participants')
    .update({ identity_doc_file_path: verified })
    .eq('id', s.participant_id);

  // Log — fire-and-forget for replace
  logAccess(settlementId, user.id, 'replace');

  return NextResponse.json({ success: true, path: verified }, { headers: NO_STORE });
}

/* ── DELETE: remove file ────────────────────────────── */

export async function DELETE(req: NextRequest) {
  const user = await requireAdmin();
  const body = await req.json();
  const { settlement_id } = body;

  if (!settlement_id) {
    return NextResponse.json({ error: 'settlement_id required' }, { status: 400 });
  }

  const { data: s } = await supabaseAdmin
    .from('inf_settlements')
    .select('participant_id')
    .eq('id', settlement_id)
    .single();

  if (!s) {
    return NextResponse.json({ error: 'settlement not found' }, { status: 404 });
  }

  const filePath = await getIdDocPath(s.participant_id);

  // Log — await required for delete; skip if table missing
  const logResult = await logAccess(settlement_id, user.id, 'delete');
  if (logResult.error && !isTableMissingError(logResult.error.message)) {
    console.error('[docs DELETE] access log failed', logResult.error.message);
    return NextResponse.json({ error: '접근 로그 기록 실패' }, { status: 500 });
  }

  if (filePath) {
    await supabaseAdmin.storage.from('settlement-docs').remove([filePath]);
  }

  await supabaseAdmin
    .from('inf_participants')
    .update({ identity_doc_file_path: null })
    .eq('id', s.participant_id);

  return NextResponse.json({ success: true }, { headers: NO_STORE });
}
