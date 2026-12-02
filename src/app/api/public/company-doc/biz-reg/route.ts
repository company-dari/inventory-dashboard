import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-server';

export async function GET() {
  const { data: signed } = await supabaseAdmin.storage
    .from('company-docs')
    .createSignedUrl('mayacrew-biz-reg.pdf', 300, {
      download: '마야크루_사업자등록증.pdf',
    });

  if (!signed?.signedUrl) {
    return NextResponse.json({ error: '파일을 찾을 수 없습니다.' }, { status: 404 });
  }

  return NextResponse.redirect(signed.signedUrl);
}
