import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-server';
import { requireAdmin } from '@/lib/auth';
import { getMonthlyAmounts, getCampaignAmounts, formatSlackMonthly } from '@/lib/influencer/metrics';

export async function GET(req: NextRequest) {
  await requireAdmin();
  const month = req.nextUrl.searchParams.get('month'); // YYYY-MM
  const format = req.nextUrl.searchParams.get('format'); // 'slack' for Slack copy

  if (!month) {
    return NextResponse.json({ error: 'month parameter required (YYYY-MM)' }, { status: 400 });
  }

  // Fetch settlements for the month (based on created_at)
  const startDate = `${month}-01`;
  const [year, mon] = month.split('-').map(Number);
  const nextMonth = mon === 12 ? `${year + 1}-01-01` : `${year}-${String(mon + 1).padStart(2, '0')}-01`;

  const { data: settlements, error } = await supabaseAdmin
    .from('inf_settlements')
    .select('id, participant_id, gross_amount, net_amount, income_tax_amount, local_tax_amount, tax_type, payment_status, created_at, actual_paid_date')
    .gte('created_at', startDate)
    .lt('created_at', nextMonth);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const amounts = getMonthlyAmounts(settlements ?? []);

  // Fetch campaigns with participants for campaign-level breakdown
  const { data: campaigns } = await supabaseAdmin
    .from('inf_campaigns')
    .select('id, name, budget, month, status')
    .eq('month', month);

  const campaignBreakdowns = [];
  for (const c of campaigns ?? []) {
    const { data: participants } = await supabaseAdmin
      .from('inf_participants')
      .select('id, fee, is_archived, settlement_status')
      .eq('campaign_id', c.id);

    const campSettlements = (settlements ?? []).filter(s =>
      (participants ?? []).some(p => p.id === s.participant_id)
    );

    const campAmounts = getCampaignAmounts(c, participants ?? [], campSettlements);

    campaignBreakdowns.push({
      id: c.id,
      name: c.name,
      status: c.status,
      ...campAmounts,
    });
  }

  if (format === 'slack') {
    const slackText = formatSlackMonthly(month, amounts);
    return NextResponse.json({ text: slackText });
  }

  return NextResponse.json({
    month,
    ...amounts,
    campaigns: campaignBreakdowns,
  });
}
