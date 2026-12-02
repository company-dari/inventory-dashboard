import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-server';
import type { DashboardData, DashboardCampaignSummary, CampaignStatus, WeeklyTaskItem, WeeklyTaskSummary, WeeklyStep, RecentUploadItem } from '@/lib/types/influencer';
import { getScheduleDate, getCampaignChannel } from '@/lib/types/influencer';
import { daysBetween } from '@/lib/dday';
import { getSkipConfig, getParticipantStep, isParticipantCompletedSimple, calcProductExecution, getMonthlyBudget } from '@/lib/influencer/metrics';
import { isPaidCollab } from '@/lib/types/influencer';

export async function GET() {
  const now = new Date();
  const year = now.getFullYear();
  const monthStart = `${year}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const yearStart = `${year}-01-01`;

  const [
    { count: activeCampaigns },
    { data: budgetSetting },
    { data: annualBudgetSetting },
    { data: campaignsRaw },
    { data: monthlyPaidSettlements },
    { data: annualPaidSettlements },
    { data: waitingSettlements },
    { data: pendingDocsParticipants },
    // Submission asset alerts (parallelized)
    { count: proposalUnreviewed },
    { count: roughCutUnreviewed },
    { count: revisionWaiting },
    { data: finalUploads },
    // Deliverable settings
    { data: allDeliverables },
  ] = await Promise.all([
    supabaseAdmin
      .from('inf_campaigns')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'active'),
    supabaseAdmin
      .from('inf_settings')
      .select('value')
      .eq('key', 'default_budget')
      .single(),
    supabaseAdmin
      .from('inf_settings')
      .select('value')
      .eq('key', 'annual_budget')
      .single(),
    supabaseAdmin
      .from('inf_campaigns')
      .select(`*, inf_participants(
        id, status, is_archived, consent_status, consent_token_expires_at, created_at,
        fee, product_cost, collab_type, campaign_id, published_url, settlement_status,
        uploaded_at, confirmed_upload_date, planned_upload_date, confirmed_draft_date,
        planned_draft_date, confirmed_edit_date, planned_edit_date, draft_received_at,
        edit_received_at, planned_payment_date, channel, name, display_name,
        publish_deadline, settlement_token, product
      )`)
      .in('status', ['active', 'preparing'])
      .order('created_at', { ascending: false }),
    // Monthly paid settlements (by paid_date)
    supabaseAdmin
      .from('inf_settlements')
      .select('net_amount, gross_amount, paid_date')
      .eq('payment_status', 'paid')
      .gte('paid_date', monthStart),
    // Annual paid settlements
    supabaseAdmin
      .from('inf_settlements')
      .select('net_amount, gross_amount, paid_date')
      .eq('payment_status', 'paid')
      .gte('paid_date', yearStart),
    // Waiting settlements with planned_date
    supabaseAdmin
      .from('inf_settlements')
      .select('id, net_amount, gross_amount, planned_date, created_at, participant_id')
      .in('payment_status', ['waiting', 'requested']),
    // Participants with settlement link sent > 3 days ago, still pending
    supabaseAdmin
      .from('inf_participants')
      .select('id, name, display_name, settlement_token_expires_at')
      .eq('settlement_status', 'docs_requested')
      .gt('fee', 0)
      .lt('settlement_token_expires_at', new Date(now.getTime() + 11 * 86400000).toISOString()),
    // Submission asset alerts
    supabaseAdmin
      .from('campaign_submission_assets')
      .select('*', { count: 'exact', head: true })
      .eq('stage', 'proposal')
      .eq('status', 'received'),
    supabaseAdmin
      .from('campaign_submission_assets')
      .select('*', { count: 'exact', head: true })
      .eq('stage', 'rough_cut')
      .eq('status', 'received'),
    supabaseAdmin
      .from('campaign_submission_assets')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'revision_requested'),
    supabaseAdmin
      .from('campaign_submission_assets')
      .select('participant_id')
      .eq('stage', 'final_upload'),
    // Deliverable settings
    supabaseAdmin
      .from('inf_settings')
      .select('key, value')
      .like('key', 'dlv:%'),
  ]);

  // ─── [FIX] totalParticipants / pendingConsent: active 캠페인 참여자만 ───
  const allActiveParts = (campaignsRaw ?? []).flatMap(
    (c: Record<string, unknown>) => {
      const parts = (c.inf_participants as Record<string, unknown>[]) ?? [];
      return parts.filter((p) => p.status !== 'cancelled' && !p.is_archived);
    },
  );

  // ─── KST dates (checklist + single-pass) ───
  const kstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const todayStr = kstNow.toISOString().slice(0, 10);
  const kstThreshold = new Date(kstNow.getTime() + 3 * 86400000);
  const dueThreshold = kstThreshold.toISOString().slice(0, 10);

  const effectiveDate = (p: Record<string, unknown>, confirmed: string, planned: string) =>
    (p[confirmed] as string | null) || (p[planned] as string | null);

  // 캠페인별 collab_type 맵
  const campaignCollabMap: Record<string, string> = {};
  for (const c of campaignsRaw ?? []) {
    campaignCollabMap[c.id as string] = (c.collab_type as string) || 'free_seeding';
  }
  const isPaidCampaign = (p: Record<string, unknown>) => {
    const ct = (p.collab_type as string) || campaignCollabMap[p.campaign_id as string] || '';
    return ct === 'fixed_fee' || ct === 'fixed_fee_rs';
  };

  // pendingSettlement: inf_settlements 기반 (source of truth)
  const pendingSettlement = (waitingSettlements ?? []).length;

  // ─── Single-pass computation over allActiveParts ───
  let pendingConsent = 0;
  let monthlyContractProductCost = 0;
  let monthlyContractFee = 0;
  let annualContractProductCost = 0;
  let annualContractFee = 0;
  let monthlyConfirmedFee = 0;
  let annualConfirmedFee = 0;
  const productExecutionEntries: { product: unknown; fee: number }[] = [];
  let uploadOverdue = 0;
  let draftOverdue = 0;
  let editOverdue = 0;
  let uploadToday = 0;
  let draftToday = 0;
  let editToday = 0;
  let consentExpiring = 0;

  for (const p of allActiveParts) {
    if (p.consent_status === 'not_sent' || p.consent_status === 'sent') {
      pendingConsent++;
    }

    const createdAt = p.created_at as string;
    const fee = Number(p.fee) || 0;
    const productCost = Number(p.product_cost) || 0;
    const paid = isPaidCampaign(p);

    if (createdAt >= monthStart) {
      monthlyContractProductCost += productCost;
      if (paid) {
        monthlyContractFee += fee;
        if (p.published_url && p.settlement_status !== 'paid') {
          monthlyConfirmedFee += fee;
        }
      }
    }

    if (createdAt >= yearStart) {
      annualContractProductCost += productCost;
      if (paid) {
        annualContractFee += fee;
        if (p.published_url && p.settlement_status !== 'paid') {
          annualConfirmedFee += fee;
        }
        productExecutionEntries.push({ product: p.product, fee });
      }
    }

    const uploadDate = effectiveDate(p, 'confirmed_upload_date', 'planned_upload_date');
    const draftDate = effectiveDate(p, 'confirmed_draft_date', 'planned_draft_date');
    const editDate = effectiveDate(p, 'confirmed_edit_date', 'planned_edit_date');

    if (uploadDate) {
      if (uploadDate < todayStr && !p.uploaded_at) uploadOverdue++;
      if (uploadDate === todayStr && !p.uploaded_at) uploadToday++;
    }
    if (draftDate) {
      if (draftDate < todayStr && !p.draft_received_at) draftOverdue++;
      if (draftDate === todayStr && !p.draft_received_at) draftToday++;
    }
    if (editDate) {
      if (editDate < todayStr && !p.edit_received_at) editOverdue++;
      if (editDate === todayStr && !p.edit_received_at) editToday++;
    }

    if (p.consent_status !== 'agreed' && p.consent_status !== 'expired') {
      const exp = p.consent_token_expires_at as string | null;
      if (exp) {
        const expDate = exp.slice(0, 10);
        if (expDate >= todayStr && expDate <= dueThreshold) consentExpiring++;
      }
    }
  }

  const totalParticipants = allActiveParts.length;
  const monthlyContractTotal = monthlyContractProductCost + monthlyContractFee;
  const annualContractTotal = annualContractProductCost + annualContractFee;

  // ─── [FIX] 예산: E-5 로직 (monthly budget fallback) ───
  const settingsMonthlyBudget = (budgetSetting?.value as Record<string, number>)?.monthly ?? 0;
  const campaignBudgetSum = (campaignsRaw ?? [])
    .filter((c: Record<string, unknown>) => c.status === 'active' && !c.is_archived)
    .reduce((sum: number, c: Record<string, unknown>) => sum + (Number(c.budget) || 0), 0);
  const { amount: monthlyBudget, isFallback: isBudgetFallback } = getMonthlyBudget(settingsMonthlyBudget, campaignBudgetSum);

  const annualBudget = (annualBudgetSetting?.value as Record<string, number>)?.amount ?? 0;

  const productExecution = calcProductExecution(productExecutionEntries);

  // ─── Campaign summaries (보관 제외) ───
  const campaigns: DashboardCampaignSummary[] = (campaignsRaw ?? []).filter((c: Record<string, unknown>) => !c.is_archived).map((c: Record<string, unknown>) => {
    const parts = (c.inf_participants as Record<string, unknown>[]) ?? [];
    const activeParts = parts.filter((p) => p.status !== 'cancelled');
    const skip = getSkipConfig(c as Record<string, unknown>);

    // completedCount: 실제 완료 정의 사용
    const completedCount = activeParts.filter((p) =>
      isParticipantCompletedSimple({
        fee: Number(p.fee) || 0,
        uploaded_at: p.uploaded_at,
        settlement_status: p.settlement_status as string,
      }),
    ).length;

    // per-step counts (for stack bar)
    const stepCounts: Partial<Record<WeeklyStep, number>> = {};
    let delayedCount = 0;
    for (const p of activeParts) {
      if (isParticipantCompletedSimple({
        fee: Number(p.fee) || 0,
        uploaded_at: p.uploaded_at,
        settlement_status: p.settlement_status as string,
      })) continue;
      const step = getParticipantStep(p, skip);
      // 무가 upload 완료 → skip
      if (step === 'payment' && !((Number(p.fee) || 0) > 0)) continue;
      stepCounts[step] = (stepCounts[step] || 0) + 1;
      // Check if delayed (overdue)
      if (step === 'draft' || step === 'edit' || step === 'upload') {
        const sd = getScheduleDate(p, step);
        if (sd.date && sd.date < todayStr) delayedCount++;
      }
    }

    return {
      id: c.id as string,
      name: c.name as string,
      month: (c.month as string) || null,
      status: c.status as CampaignStatus,
      budget: Number(c.budget) || 0,
      participantCount: activeParts.length,
      consentAgreed: activeParts.filter((p) => p.consent_status === 'agreed').length,
      uploadDone: completedCount,
      totalFee: activeParts.reduce((s, p) => s + (Number(p.fee) || 0), 0),
      totalProductCost: activeParts.reduce((s, p) => s + (Number(p.product_cost) || 0), 0),
      stepCounts,
      completedCount,
      delayedCount,
    };
  });

  // Settlement payment metrics
  const monthlyPaid = (monthlyPaidSettlements ?? []).reduce(
    (sum, r) => sum + (Number(r.net_amount) || Number(r.gross_amount) || 0), 0,
  );
  const monthlyPaidCount = (monthlyPaidSettlements ?? []).length;
  const annualPaid = (annualPaidSettlements ?? []).reduce(
    (sum, r) => sum + (Number(r.net_amount) || Number(r.gross_amount) || 0), 0,
  );

  const totalWaitingAmount = (waitingSettlements ?? []).reduce(
    (sum, r) => sum + (Number(r.net_amount) || Number(r.gross_amount) || 0), 0,
  );
  const totalWaitingCount = pendingSettlement + (pendingDocsParticipants ?? []).length;

  // ─── Today's Checklist ───
  const overdueInfoCount = (pendingDocsParticipants ?? []).filter(p => {
    if (!p.settlement_token_expires_at) return false;
    const sentAt = new Date(p.settlement_token_expires_at).getTime() - 14 * 86400000;
    return (now.getTime() - sentAt) > 3 * 86400000;
  }).length;
  const dueSoonCount = (waitingSettlements ?? []).filter(s => {
    if (!s.planned_date) return false;
    return s.planned_date <= dueThreshold && s.planned_date >= todayStr;
  }).length;
  const overduePaymentCount = (waitingSettlements ?? []).filter(s => {
    if (!s.planned_date) return false;
    return s.planned_date < todayStr;
  }).length;

  const todayChecklist: { type: string; label: string; count: number }[] = [];

  if (uploadOverdue > 0) todayChecklist.push({ type: 'upload_overdue', label: '업로드 지연 (마감일 경과)', count: uploadOverdue });
  if (draftOverdue > 0) todayChecklist.push({ type: 'draft_overdue', label: '초안 미제출 (마감일 경과)', count: draftOverdue });
  if (editOverdue > 0) todayChecklist.push({ type: 'edit_overdue', label: '수정본 미제출 (마감일 경과)', count: editOverdue });
  if (overduePaymentCount > 0) todayChecklist.push({ type: 'payment_overdue', label: '지급 지연 (예정일 경과)', count: overduePaymentCount });

  if (uploadToday > 0) todayChecklist.push({ type: 'upload_due_today', label: '오늘 업로드 마감', count: uploadToday });
  if (draftToday > 0) todayChecklist.push({ type: 'draft_due_today', label: '오늘 초안 마감', count: draftToday });
  if (editToday > 0) todayChecklist.push({ type: 'edit_due_today', label: '오늘 수정본 마감', count: editToday });
  if (consentExpiring > 0) todayChecklist.push({ type: 'consent_expiring', label: '동의서 만료 임박 (D-3 이내)', count: consentExpiring });
  if (dueSoonCount > 0) todayChecklist.push({ type: 'payment_due_soon', label: '지급 예정일 임박 (D-3 이내)', count: dueSoonCount });

  if (overdueInfoCount > 0) todayChecklist.push({ type: 'settlement_info_overdue', label: '정산 정보 미회수 (3일 경과)', count: overdueInfoCount });

  const finalUploadPids = new Set((finalUploads ?? []).map(a => a.participant_id));
  const uploadOverdueSubmission = allActiveParts.filter(p => {
    const deadline = (p.publish_deadline as string | null) || effectiveDate(p, 'confirmed_upload_date', 'planned_upload_date');
    return deadline && deadline < todayStr && !finalUploadPids.has(p.id as string);
  }).length;

  if ((proposalUnreviewed ?? 0) > 0) todayChecklist.push({ type: 'proposal_unreviewed', label: '기획안 확인 필요', count: proposalUnreviewed ?? 0 });
  if ((roughCutUnreviewed ?? 0) > 0) todayChecklist.push({ type: 'rough_cut_unreviewed', label: '가편집본 확인 필요', count: roughCutUnreviewed ?? 0 });
  if ((revisionWaiting ?? 0) > 0) todayChecklist.push({ type: 'revision_waiting', label: '수정본 대기', count: revisionWaiting ?? 0 });
  if (uploadOverdueSubmission > 0) todayChecklist.push({ type: 'upload_overdue_submission', label: '업로드 예정일 경과', count: uploadOverdueSubmission });

  // ─── Weekly Tasks — 1 participant = 1 row ───
  // [FIX] metrics.ts의 getParticipantStep 사용, skip 설정 기반

  const dlvMap: Record<string, Record<string, unknown>> = {};
  for (const d of allDeliverables ?? []) {
    const parts = d.key.split(':');
    if (parts.length >= 3) {
      const pid = parts[1];
      const st = parts[2];
      const k = `${pid}:${st}`;
      dlvMap[k] = d.value as Record<string, unknown>;
    }
  }

  const weeklyTasks: WeeklyTaskItem[] = [];

  for (const c of campaignsRaw ?? []) {
    const campName = c.name as string;
    const campId = c.id as string;
    const campChannel = getCampaignChannel(c as { channel?: string; name?: string });
    const campCollabType = (c.collab_type as string) || 'free_seeding';
    // [FIX] skip 설정 사용
    const skip = getSkipConfig(c as Record<string, unknown>);
    const parts = (c.inf_participants as Record<string, unknown>[]) ?? [];

    for (const p of parts) {
      if (p.status === 'cancelled') continue;

      const step = getParticipantStep(p, skip);

      // Skip completed participants
      if (isParticipantCompletedSimple({
        fee: Number(p.fee) || 0,
        uploaded_at: p.uploaded_at,
        settlement_status: p.settlement_status as string,
      })) continue;

      // 무가 참여자: upload 완료 후 payment 단계 스킵
      const hasFee = (Number(p.fee) || 0) > 0;
      if (step === 'payment' && !hasFee) continue;

      // Determine date for the current step
      let scheduledDate: string | null = null;
      let isConfirmed = false;
      if (step === 'consent') {
        // 섭외: 동의서 만료일을 예정일로 사용
        const exp = p.consent_token_expires_at as string | null;
        if (exp) {
          scheduledDate = exp.slice(0, 10);
          isConfirmed = true;
        }
      } else if (step === 'draft' || step === 'edit' || step === 'upload') {
        const sd = getScheduleDate(p, step);
        scheduledDate = sd.date;
        isConfirmed = sd.isConfirmed;
      } else if (step === 'payment') {
        scheduledDate = (p.planned_payment_date as string | null) ?? null;
        isConfirmed = !!scheduledDate;
      }

      const diff = scheduledDate ? daysBetween(new Date(), scheduledDate) : null;
      const isOverdue = diff !== null && diff < 0;
      const overdueDays = isOverdue ? Math.abs(diff!) : 0;
      const daysUntil = diff;

      const dlvKey = `${p.id}:${step}`;
      const dlv = dlvMap[dlvKey] || null;

      weeklyTasks.push({
        participant_id: p.id as string,
        campaign_id: campId,
        display_name: ((p.name || p.display_name || '') as string),
        channel: (p.channel || null) as string | null,
        campaign_name: campName,
        campaign_channel: campChannel,
        collab_type: campCollabType,
        step,
        scheduled_date: scheduledDate,
        is_confirmed: isConfirmed,
        is_overdue: isOverdue,
        overdue_days: overdueDays,
        days_until: daysUntil,
        deliverable_status: dlv ? (dlv.status as string) : null,
        deliverable_version: dlv ? (dlv.version as number) : undefined,
        fee: Number(p.fee) || 0,
        settlement_token: (p.settlement_token as string) || null,
        settlement_status: (p.settlement_status as string) || null,
        uploaded_at: (p.uploaded_at as string) || null,
      });
    }
  }

  // Sort: overdue first, then by date ascending, nulls last
  weeklyTasks.sort((a, b) => {
    if (a.is_overdue !== b.is_overdue) return a.is_overdue ? -1 : 1;
    const da = a.scheduled_date || '9999-12-31';
    const db = b.scheduled_date || '9999-12-31';
    if (da !== db) return da.localeCompare(db);
    return a.display_name.localeCompare(b.display_name, 'ko');
  });

  // Summary cards (5 steps — consent 추가)
  const stepOrder: WeeklyStep[] = ['consent', 'draft', 'edit', 'upload', 'payment'];
  const weeklyTaskSummary: WeeklyTaskSummary[] = stepOrder.map(step => {
    const items = weeklyTasks.filter(t => t.step === step);
    const subtitleParts = items.slice(0, 2).map(t => {
      if (t.scheduled_date) {
        const d = new Date(t.scheduled_date + 'T00:00:00');
        return `${t.display_name} ${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
      }
      return t.display_name;
    });
    return {
      step,
      count: items.length,
      overdue_count: items.filter(t => t.is_overdue).length,
      subtitle: items.length > 0 ? subtitleParts.join(', ') + (items.length > 2 ? ` 외 ${items.length - 2}명` : '') : '—',
    };
  });

  // Recent uploads — participants with uploaded_at, sorted desc
  const recentUploads: RecentUploadItem[] = [];
  for (const c of (campaignsRaw ?? [])) {
    const parts = ((c as Record<string, unknown>).inf_participants as Record<string, unknown>[]) ?? [];
    for (const p of parts) {
      if (!p.uploaded_at) continue;
      recentUploads.push({
        participant_id: p.id as string,
        display_name: (p.name || p.display_name || '') as string,
        channel: (p.channel || null) as string | null,
        uploaded_at: p.uploaded_at as string,
        published_url: (p.published_url || null) as string | null,
        campaign_name: (c as Record<string, unknown>).name as string,
      });
    }
  }
  recentUploads.sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));

  const data: DashboardData = {
    activeCampaigns: activeCampaigns ?? 0,
    totalParticipants,
    pendingConsent,
    pendingSettlement: pendingSettlement ?? 0,
    // 계약 총액 (세전)
    monthlyContractTotal,
    monthlyContractFee,
    monthlyContractProductCost,
    annualContractTotal,
    annualContractFee,
    annualContractProductCost,
    // 배정 예정 (세전)
    monthlyConfirmedFee,
    annualConfirmedFee,
    // 예산
    monthlyBudget,
    isBudgetFallback,
    annualBudget,
    productExecution,
    campaigns,
    // 정산 지표
    settlementWaitingCount: totalWaitingCount,
    settlementWaitingAmount: totalWaitingAmount,
    monthlyPaidAmount: monthlyPaid,
    monthlyPaidCount,
    annualPaidAmount: annualPaid,
    todayChecklist,
    weeklyTasks,
    weeklyTaskSummary,
    recentUploads,
  };

  return NextResponse.json(data);
}
