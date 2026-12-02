import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-server';
import { requireAdmin } from '@/lib/auth';
import { calcTaxBreakdown } from '@/lib/influencer/metrics';

interface IntegrityIssue {
  check: string;
  severity: 'error' | 'warning';
  description: string;
  items: Array<{ id: string; detail: string }>;
}

export async function GET() {
  await requireAdmin();

  const issues: IntegrityIssue[] = [];

  // 1. 참여자 없는 정산 레코드
  const { data: orphanedSettlements } = await supabaseAdmin
    .from('inf_settlements')
    .select('id, participant_id')
    .not('participant_id', 'is', null);

  if (orphanedSettlements) {
    const { data: allParticipants } = await supabaseAdmin
      .from('inf_participants')
      .select('id');
    const participantIds = new Set((allParticipants ?? []).map(p => p.id));
    const orphaned = orphanedSettlements.filter(s => !participantIds.has(s.participant_id));
    if (orphaned.length > 0) {
      issues.push({
        check: 'orphaned_settlements',
        severity: 'error',
        description: '참여자 없는 정산 레코드',
        items: orphaned.map(s => ({ id: s.id, detail: `participant_id: ${s.participant_id}` })),
      });
    }
  }

  // 2. participant_id 중복 정산
  const { data: allSettlements } = await supabaseAdmin
    .from('inf_settlements')
    .select('id, participant_id');

  if (allSettlements) {
    const pidCounts: Record<string, string[]> = {};
    for (const s of allSettlements) {
      if (!pidCounts[s.participant_id]) pidCounts[s.participant_id] = [];
      pidCounts[s.participant_id].push(s.id);
    }
    const duplicates = Object.entries(pidCounts).filter(([, ids]) => ids.length > 1);
    if (duplicates.length > 0) {
      issues.push({
        check: 'duplicate_settlements',
        severity: 'error',
        description: 'participant_id 중복 정산',
        items: duplicates.map(([pid, ids]) => ({
          id: pid,
          detail: `정산 ${ids.length}건: ${ids.join(', ')}`,
        })),
      });
    }
  }

  // 3. 실지급액 ≠ 계산값
  const { data: settlementsForCheck } = await supabaseAdmin
    .from('inf_settlements')
    .select('id, participant_id, gross_amount, net_amount, tax_type');

  if (settlementsForCheck) {
    const mismatchedNet = settlementsForCheck.filter(s => {
      if (!s.gross_amount || !s.tax_type) return false;
      const tax = calcTaxBreakdown(s.gross_amount, s.tax_type);
      return Math.abs((s.net_amount || 0) - tax.netAmount) > 1; // Allow ±1 rounding
    });
    if (mismatchedNet.length > 0) {
      issues.push({
        check: 'net_amount_mismatch',
        severity: 'warning',
        description: '실지급액 ≠ 계산값',
        items: mismatchedNet.map(s => {
          const tax = calcTaxBreakdown(s.gross_amount, s.tax_type);
          return {
            id: s.id,
            detail: `DB: ${s.net_amount}, 계산: ${tax.netAmount} (차이: ${(s.net_amount || 0) - tax.netAmount})`,
          };
        }),
      });
    }
  }

  // 4. 배정 > 예산
  const { data: campaigns } = await supabaseAdmin
    .from('inf_campaigns')
    .select('id, name, budget, status')
    .in('status', ['active', 'preparing']);

  if (campaigns) {
    for (const c of campaigns) {
      if (!c.budget || c.budget <= 0) continue;
      const { data: parts } = await supabaseAdmin
        .from('inf_participants')
        .select('fee, is_archived')
        .eq('campaign_id', c.id);

      const allocated = (parts ?? [])
        .filter(p => !(p as any).is_archived)
        .reduce((sum, p) => sum + (Number((p as any).fee) || 0), 0);

      if (allocated > c.budget) {
        issues.push({
          check: 'over_budget',
          severity: 'warning',
          description: `배정(${allocated.toLocaleString()}) > 예산(${c.budget.toLocaleString()})`,
          items: [{ id: c.id, detail: `${c.name}: 배정 ${allocated.toLocaleString()} / 예산 ${c.budget.toLocaleString()}` }],
        });
      }
    }
  }

  // 5. 무가인데 fee > 0
  const { data: campaignsAll } = await supabaseAdmin
    .from('inf_campaigns')
    .select('id, name, collab_type');

  if (campaignsAll) {
    const freeCampaignIds = campaignsAll
      .filter(c => c.collab_type === 'free_seeding' || c.collab_type === 'free_collab')
      .map(c => c.id);

    if (freeCampaignIds.length > 0) {
      const { data: freeParts } = await supabaseAdmin
        .from('inf_participants')
        .select('id, name, fee, campaign_id')
        .in('campaign_id', freeCampaignIds)
        .gt('fee', 0);

      if (freeParts && freeParts.length > 0) {
        issues.push({
          check: 'free_with_fee',
          severity: 'warning',
          description: '무가 캠페인인데 fee > 0',
          items: freeParts.map(p => ({
            id: p.id,
            detail: `${p.name}: fee=${p.fee} (캠페인: ${campaignsAll.find(c => c.id === p.campaign_id)?.name})`,
          })),
        });
      }
    }
  }

  // 6. 지급 완료인데 실지급일 없음
  const { data: paidNoDate } = await supabaseAdmin
    .from('inf_settlements')
    .select('id, participant_id, paid_date, actual_paid_date')
    .eq('payment_status', 'paid');

  if (paidNoDate) {
    const noDate = paidNoDate.filter(s => !s.paid_date && !s.actual_paid_date);
    if (noDate.length > 0) {
      issues.push({
        check: 'paid_no_date',
        severity: 'warning',
        description: '지급 완료인데 실지급일 없음',
        items: noDate.map(s => ({
          id: s.id,
          detail: `participant_id: ${s.participant_id}`,
        })),
      });
    }
  }

  // 7. 업로드 확인인데 정산 링크 없음 (유가만)
  const { data: uploadedNoToken } = await supabaseAdmin
    .from('inf_participants')
    .select('id, name, fee, published_url, settlement_token, settlement_status')
    .not('published_url', 'is', null)
    .gt('fee', 0);

  if (uploadedNoToken) {
    const noLink = uploadedNoToken.filter(p =>
      !p.settlement_token &&
      (!p.settlement_status || p.settlement_status === 'none' || p.settlement_status === 'not_sent')
    );
    if (noLink.length > 0) {
      issues.push({
        check: 'uploaded_no_settlement_link',
        severity: 'warning',
        description: '업로드 확인인데 정산 링크 없음',
        items: noLink.map(p => ({
          id: p.id,
          detail: `${p.name}: fee=${p.fee}`,
        })),
      });
    }
  }

  return NextResponse.json({
    checked_at: new Date().toISOString(),
    total_issues: issues.reduce((sum, i) => sum + i.items.length, 0),
    checks: issues,
  });
}
