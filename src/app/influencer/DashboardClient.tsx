'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import { formatKRW } from '@/lib/helpers';
import { isPaidCollab, formatCampaignName } from '@/lib/types/influencer';
import type { DashboardData, WeeklyTaskItem, RecentUploadItem } from '@/lib/types/influencer';
import { colors, radii, STEP_LABELS } from '@/lib/influencer/styles';
import { Empty } from '@/lib/influencer/ui';

/* ── Types ───────────────────────────────────────────── */

interface CalendarEvent {
  id: string;
  type: string;
  date: string;
  title: string;
  campaign_name: string;
  participant_id: string;
  campaign_id: string;
  is_confirmed: boolean;
  is_completed: boolean;
  is_overdue: boolean;
  channel: string | null;
  memo?: string | null;
  schedule_id?: string;
}

/* ── Constants ───────────────────────────────────────── */

const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'] as const;
const SECTION_GAP = 24;
const CARD_GAP = 16;

/* ── Color system ─────────────────────────────────── */

const STEP_DOT: Record<string, string> = {
  consent: '#CDD2D8',
  draft: '#8FAEE0',
  edit: '#7FC4CE',
  upload: '#86C9A8',
  payment: '#F0B86E',
};

const SETTLE_DOT: Record<string, string> = {
  docs_requested: '#F0B86E',
  docs_submitted: '#7FC4CE',
  payment_waiting: '#8FAEE0',
  payment_requested: '#8FAEE0',
  paid: '#86C9A8',
};

const SETTLE_LABELS: Record<string, string> = {
  docs_requested: '정보 대기',
  docs_submitted: '확인 필요',
  payment_waiting: '지급 대기',
  payment_requested: '지급 대기',
  paid: '지급 완료',
};

/* Calendar bar colors */
const CAL_COLORS: Record<string, { bar: string; bg: string }> = {
  draft: { bar: '#8FAEE0', bg: '#EAF0FA' },
  edit: { bar: '#7FC4CE', bg: '#E8F4F6' },
  upload: { bar: '#86C9A8', bg: '#E9F6EF' },
  payment: { bar: '#F0B86E', bg: '#FBF1E3' },
  consent: { bar: '#CDD2D8', bg: '#F4F5F7' },
};

/* Calendar step labels */
const CAL_LABELS: Record<string, string> = {
  consent: '섭외',
  draft: '기획안',
  edit: '가편집본',
  upload: '업로드',
  payment: '지급일',
};

/* ── Channel normalization ───────────────────────── */

function normalizeChannel(raw: string | null | undefined, publishedUrl?: string | null): { label: string; dot: string } {
  if (raw) {
    const n = raw.trim().toLowerCase().replace(/\s+/g, '');
    if (['threads', 'thread', '스레드'].includes(n)) return { label: '스레드', dot: '#C3A9DE' };
    if (['instagram', 'insta', 'ig', '인스타', '인스타그램'].includes(n)) return { label: '인스타그램', dot: '#E8A0B4' };
    if (['tiktok', 'tiktok', '틱톡'].includes(n)) return { label: '틱톡', dot: '#8FAEE0' };
    if (['youtube', 'yt', '유튜브'].includes(n)) return { label: '유튜브', dot: '#F0B86E' };
    if (['blog', '블로그'].includes(n)) return { label: '블로그', dot: '#CDD2D8' };
  }
  if (publishedUrl) {
    try {
      const host = new URL(publishedUrl).hostname;
      if (host.includes('threads.net') || host.includes('threads.com')) return { label: '스레드', dot: '#C3A9DE' };
      if (host.includes('instagram.com')) return { label: '인스타그램', dot: '#E8A0B4' };
      if (host.includes('tiktok.com')) return { label: '틱톡', dot: '#8FAEE0' };
      if (host.includes('youtube.com') || host.includes('youtu.be')) return { label: '유튜브', dot: '#F0B86E' };
    } catch {}
  }
  return { label: '기타', dot: '#CDD2D8' };
}

/* ── Styles ──────────────────────────────────────────── */

const CARD_BASE: React.CSSProperties = {
  background: colors.surface,
  border: `1px solid ${colors.border}`,
  borderRadius: radii.card,
  padding: '20px 24px',
  display: 'flex',
  flexDirection: 'column',
};

const COL_HDR: React.CSSProperties = {
  fontSize: 13, color: colors.textSecondary,
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};

const KPI_NUM: React.CSSProperties = {
  fontSize: 32, fontWeight: 700, letterSpacing: '-0.03em',
  fontVariantNumeric: 'tabular-nums',
};

const CELL_CLIP: React.CSSProperties = {
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
};

const dotWrap: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 7 };
const dotS = (c: string): React.CSSProperties => ({ width: 7, height: 7, borderRadius: '50%', background: c, flex: 'none' });
const dotTxt: React.CSSProperties = { fontSize: 12, fontWeight: 400, color: colors.textPrimary, whiteSpace: 'nowrap' };

const FOOTER_STYLE: React.CSSProperties = {
  height: 38,
  paddingTop: 10,
  borderTop: '1px solid var(--border)',
  marginTop: 12,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flex: 'none',
};

/* ── Card wrapper ──────────────────────────────────── */

function DashCard({ title, right, children, style }: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  return (
    <div style={{ ...CARD_BASE, ...style }}>
      <div style={{
        display: 'flex', justifyContent: 'space-between',
        alignItems: 'baseline', marginBottom: 16, flex: 'none',
      }}>
        <span style={{ fontSize: 14, fontWeight: 600, color: colors.textPrimary }}>{title}</span>
        {right}
      </div>
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {children}
      </div>
    </div>
  );
}

/* ── Helpers ──────────────────────────────────────────── */

function fmtDate(d: string | null | undefined): string {
  if (!d) return '—';
  const dateStr = d.includes('T') ? d.slice(0, 10) : d;
  const dt = new Date(dateStr + 'T00:00:00');
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}

/* ── Calendar grid builder ───────────────────────────── */

interface CalCell { day: number | null; dateStr: string; events: CalendarEvent[]; }

function buildCalGrid(year: number, month: number, events: CalendarEvent[]): CalCell[][] {
  const first = new Date(year, month - 1, 1);
  const last = new Date(year, month, 0);
  const startDow = first.getDay();
  const daysInMonth = last.getDate();
  const byDate = new Map<string, CalendarEvent[]>();
  for (const ev of events) {
    const arr = byDate.get(ev.date);
    if (arr) arr.push(ev); else byDate.set(ev.date, [ev]);
  }
  const weeks: CalCell[][] = [];
  let week: CalCell[] = [];
  for (let i = 0; i < startDow; i++) week.push({ day: null, dateStr: '', events: [] });
  for (let d = 1; d <= daysInMonth; d++) {
    const ds = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    week.push({ day: d, dateStr: ds, events: byDate.get(ds) ?? [] });
    if (week.length === 7) { weeks.push(week); week = []; }
  }
  while (week.length > 0 && week.length < 7) week.push({ day: null, dateStr: '', events: [] });
  if (week.length > 0) weeks.push(week);
  return weeks;
}

/* ══════════════════════════════════════════════════════ */

export default function InfluencerDashboardClient() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  /* expand toggles */
  const [showAllTasks, setShowAllTasks] = useState(false);
  const [showAllPayment, setShowAllPayment] = useState(false);
  const [showAllUploads, setShowAllUploads] = useState(false);

  /* task filter */
  const [taskFilter, setTaskFilter] = useState('전체');

  /* calendar — current month only */
  const [calEvents, setCalEvents] = useState<CalendarEvent[]>([]);
  const calNow = useMemo(() => new Date(), []);
  const calY = calNow.getFullYear();
  const calM = calNow.getMonth() + 1;
  const calMonthStr = `${calY}-${String(calM).padStart(2, '0')}`;

  /* calendar day popover */
  const [dayPopover, setDayPopover] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dayPopover) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDayPopover(null); };
    const onClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) setDayPopover(null);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onClick); };
  }, [dayPopover]);

  /* ── Data fetch ─────────────────────────── */

  const refreshData = useCallback(() => {
    fetch('/api/influencer/dashboard')
      .then(r => r.json())
      .then(d => { if (d && typeof d.activeCampaigns === 'number') setData(d); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { refreshData(); }, [refreshData]);

  /* ── Calendar fetch ─────────────────────── */

  useEffect(() => {
    const first = new Date(calY, calM - 1, 1);
    const lastDate = new Date(calY, calM, 0);
    const startD = new Date(first); startD.setDate(startD.getDate() - 7);
    const endD = new Date(lastDate); endD.setDate(endD.getDate() + 7);
    const pad = (n: number) => String(n).padStart(2, '0');
    const start = `${startD.getFullYear()}-${pad(startD.getMonth() + 1)}-${pad(startD.getDate())}`;
    const end = `${endD.getFullYear()}-${pad(endD.getMonth() + 1)}-${pad(endD.getDate())}`;
    fetch(`/api/influencer/calendar?start=${start}&end=${end}`)
      .then(r => r.json())
      .then(d => { setCalEvents(Array.isArray(d?.events) ? d.events : []); })
      .catch(() => {});
  }, [calY, calM]);

  /* ── Calendar derived ─────────────────── */

  const calGrid = useMemo(() => buildCalGrid(calY, calM, calEvents), [calY, calM, calEvents]);
  const todayStr = useMemo(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  }, []);

  const monthEventCount = useMemo(() => {
    const prefix = calMonthStr;
    return calEvents.filter(e => e.date.startsWith(prefix)).length;
  }, [calEvents, calMonthStr]);

  const activeLegendTypes = useMemo(() => {
    const prefix = calMonthStr;
    const types = new Set<string>();
    for (const e of calEvents) { if (e.date.startsWith(prefix)) types.add(e.type); }
    return ['consent', 'draft', 'edit', 'upload', 'payment'].filter(t => types.has(t));
  }, [calEvents, calMonthStr]);

  /* ── Loading / Error ────────────────────── */

  if (loading) {
    return (
      <AppShell showFilter={false}>
        <p style={{ color: colors.textSecondary, padding: '40px 0' }}>로딩 중...</p>
      </AppShell>
    );
  }
  if (!data) {
    return (
      <AppShell showFilter={false}>
        <Empty message="데이터를 불러올 수 없습니다" action={{ label: '새로고침', onClick: refreshData }} />
      </AppShell>
    );
  }

  /* ── Derived data ───────────────────────── */

  const allTasks = data.weeklyTasks ?? [];
  const todayD = new Date();
  const dow = todayD.getDay();
  const monOff = dow === 0 ? -6 : 1 - dow;
  const weekStartD = new Date(todayD); weekStartD.setDate(todayD.getDate() + monOff);
  const weekEndD = new Date(weekStartD); weekEndD.setDate(weekStartD.getDate() + 6);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const weekStartStr = `${weekStartD.getFullYear()}-${pad2(weekStartD.getMonth() + 1)}-${pad2(weekStartD.getDate())}`;
  const weekEndStr = `${weekEndD.getFullYear()}-${pad2(weekEndD.getMonth() + 1)}-${pad2(weekEndD.getDate())}`;

  /* KPI */
  const thisWeekTasks = allTasks.filter(t => t.step !== 'payment' && t.scheduled_date && t.scheduled_date >= weekStartStr && t.scheduled_date <= weekEndStr);
  const draftCount = thisWeekTasks.filter(t => t.step === 'draft').length;
  const editCount = thisWeekTasks.filter(t => t.step === 'edit').length;
  const uploadCount = thisWeekTasks.filter(t => t.step === 'upload').length;
  const kpi1Sub = [draftCount > 0 ? `기획안 ${draftCount}건` : '', editCount > 0 ? `가편집본 ${editCount}건` : '', uploadCount > 0 ? `업로드 ${uploadCount}건` : ''].filter(Boolean).join(', ') || '마감 항목 없음';
  const overdueCount = allTasks.filter(t => t.is_overdue && t.step !== 'payment').length;

  /* [C] 이번 주 할 일 */
  const weekTasksAll = allTasks.filter(t => t.step !== 'payment' && (t.is_overdue || (t.scheduled_date && t.scheduled_date >= weekStartStr && t.scheduled_date <= weekEndStr))).sort((a, b) => {
    if (a.is_overdue !== b.is_overdue) return a.is_overdue ? -1 : 1;
    return (a.scheduled_date || '9999').localeCompare(b.scheduled_date || '9999');
  });
  const taskFilterOptions = ['upload', 'edit', 'draft'] as const;
  const taskCounts: Record<string, number> = { '전체': weekTasksAll.length };
  for (const s of taskFilterOptions) taskCounts[STEP_LABELS[s]] = weekTasksAll.filter(t => t.step === s).length;
  const filteredTasks = taskFilter === '전체' ? weekTasksAll : weekTasksAll.filter(t => STEP_LABELS[t.step] === taskFilter);
  const TASK_VISIBLE = 6;
  const visibleTasks = showAllTasks ? filteredTasks : filteredTasks.slice(0, TASK_VISIBLE);
  const hiddenTaskCount = filteredTasks.length - TASK_VISIBLE;
  const afterWeekCount = allTasks.filter(t => t.step !== 'payment' && !t.is_overdue && t.scheduled_date && t.scheduled_date > weekEndStr).length;

  /* [E] 지급 예정 */
  const paymentPending = allTasks.filter(t => isPaidCollab(t.collab_type) && ['docs_requested', 'docs_submitted', 'payment_waiting', 'payment_requested'].includes(t.settlement_status || ''));
  const paymentTotal = paymentPending.reduce((s, t) => s + (t.fee ?? 0), 0);
  const statusGroups = ['docs_requested', 'docs_submitted', 'payment_waiting'] as const;
  const statusAmounts: Record<string, number> = {};
  for (const s of statusGroups) statusAmounts[s] = paymentPending.filter(t => t.settlement_status === s || (s === 'payment_waiting' && t.settlement_status === 'payment_requested')).reduce((sum, t) => sum + (t.fee ?? 0), 0);
  const PAYMENT_VISIBLE = 4;
  const visiblePayments = showAllPayment ? paymentPending : paymentPending.slice(0, PAYMENT_VISIBLE);
  const hiddenPaymentCount = paymentPending.length - PAYMENT_VISIBLE;

  /* [F] 최근 업로드 콘텐츠 — 최근 2주까지만 표시 */
  const twoWeeksAgo = new Date(todayD);
  twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);
  const twoWeeksAgoStr = `${twoWeeksAgo.getFullYear()}-${pad2(twoWeeksAgo.getMonth() + 1)}-${pad2(twoWeeksAgo.getDate())}`;
  const recentUploads = (data.recentUploads ?? []).filter(u => u.uploaded_at >= twoWeeksAgoStr);
  const thisMonthStart = `${todayD.getFullYear()}-${pad2(todayD.getMonth() + 1)}-01`;
  const thisMonthUploads = recentUploads.filter(u => u.uploaded_at >= thisMonthStart).length;
  const UPLOAD_VISIBLE = 6;
  const visibleUploads = showAllUploads ? recentUploads : recentUploads.slice(0, UPLOAD_VISIBLE);
  const hiddenUploadCount = recentUploads.length - UPLOAD_VISIBLE;

  function handleRowClick(t: WeeklyTaskItem) {
    if (t.step === 'payment') router.push('/influencer/settlements');
    else router.push(`/influencer/manage?campaign=${t.campaign_id}&open=${t.participant_id}`);
  }

  /* ── Calendar cell bar builder ─── */

  interface BarItem { label: string; type: string; campaignId?: string; participantId?: string; }

  function buildBars(events: CalendarEvent[]): BarItem[] {
    const nonPay = events.filter(e => e.type !== 'payment');
    const payments = events.filter(e => e.type === 'payment');
    const items: BarItem[] = nonPay.map(e => ({
      label: `${e.title} ${CAL_LABELS[e.type] || e.type}`,
      type: e.type,
      campaignId: e.campaign_id,
      participantId: e.participant_id,
    }));
    if (payments.length > 0) {
      items.push({ label: `지급일 ${payments.length}건`, type: 'payment', campaignId: payments[0].campaign_id });
    }
    return items;
  }

  function renderBar(item: BarItem, idx: number, showFull = false) {
    const cal = CAL_COLORS[item.type] || { bar: '#CDD2D8', bg: '#F4F5F7' };
    const namePart = item.type === 'payment' ? item.label : item.label.replace(/\s+\S+$/, '');
    return (
      <div
        key={idx}
        title={item.label}
        style={{
          display: 'flex', fontSize: 10, lineHeight: '14px',
          borderLeft: `2px solid ${cal.bar}`, background: cal.bg,
          padding: '2px 5px', borderRadius: '0 3px 3px 0',
          marginTop: idx === 0 ? 4 : 2, overflow: 'hidden',
          cursor: item.campaignId ? 'pointer' : 'default',
        }}
        onClick={e => {
          e.stopPropagation();
          if (item.campaignId) {
            const url = item.participantId
              ? `/influencer/manage?campaign=${item.campaignId}&open=${item.participantId}`
              : `/influencer/manage?campaign=${item.campaignId}`;
            router.push(url);
          }
        }}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, color: colors.textPrimary }}>{showFull ? item.label : namePart}</span>
      </div>
    );
  }

  /* ── Render ─────────────────────────────── */

  return (
    <AppShell showFilter={false}>
      <style>{`
        .dash-row2 {
          display: grid; grid-template-columns: 1fr 1fr;
          gap: ${CARD_GAP}px; align-items: stretch;
        }
        .dash-row3 {
          display: grid; grid-template-columns: 1fr 1fr;
          gap: ${CARD_GAP}px; align-items: stretch;
        }
        @media (max-width: 860px) { .dash-row2, .dash-row3 { grid-template-columns: 1fr; } }
      `}</style>

      <div style={{ maxWidth: 'none' }}>
        <h1 style={{ fontSize: 20, fontWeight: 600, letterSpacing: '-0.02em', margin: 0, marginBottom: SECTION_GAP }}>
          인플루언서 운영
        </h1>

        {/* ══ 1단: KPI ═══════════ */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: CARD_GAP, marginBottom: SECTION_GAP }}>
          <div style={CARD_BASE}>
            <div style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 4 }}>이번 주 마감</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginBottom: 6 }}>
              <span style={{ ...KPI_NUM, color: '#4A7BC4' }}>{thisWeekTasks.length}</span>
              <span style={{ fontSize: 13, color: colors.textSecondary, fontWeight: 400 }}>건</span>
            </div>
            <div style={{ fontSize: 13, color: colors.textSecondary }}>{kpi1Sub}</div>
          </div>
          <div style={CARD_BASE}>
            <div style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 4 }}>지연</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginBottom: 6 }}>
              <span style={{ ...KPI_NUM, color: overdueCount > 0 ? '#C08030' : colors.textPrimary }}>{overdueCount}</span>
              <span style={{ fontSize: 13, color: colors.textSecondary, fontWeight: 400 }}>건</span>
            </div>
            <div style={{ fontSize: 13, color: colors.textSecondary }}>{overdueCount === 0 ? '지연 항목 없음' : ''}</div>
          </div>
          <div style={CARD_BASE}>
            <div style={{ fontSize: 13, color: colors.textSecondary, marginBottom: 4 }}>누적 지급액</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 4, marginBottom: 6 }}>
              <span style={{ ...KPI_NUM, color: '#3F8F6C' }}>{new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 }).format(Math.round(data.annualPaidAmount ?? 0))}</span>
              <span style={{ fontSize: 13, color: colors.textSecondary, fontWeight: 400 }}>원</span>
            </div>
            <div style={{ fontSize: 13, color: colors.textSecondary }}>미지급 {formatKRW(paymentTotal)}</div>
          </div>
        </div>

        {/* ══ 2단: 이번 주 할 일 / 지급 예정 ═══════════ */}
        <div className="dash-row2" style={{ marginBottom: SECTION_GAP }}>
          {/* [C] 이번 주 할 일 */}
          <DashCard title="이번 주 할 일" right={<span style={{ fontSize: 13, color: colors.textSecondary, fontVariantNumeric: 'tabular-nums' }}>{weekStartD.getMonth() + 1}/{weekStartD.getDate()} – {weekEndD.getMonth() + 1}/{weekEndD.getDate()}, {weekTasksAll.length}건</span>}>
            <div style={{ display: 'flex', gap: 6, marginBottom: 12, flex: 'none' }}>
              {[...taskFilterOptions.map(s => STEP_LABELS[s]), '전체'].map(label => {
                const isActive = taskFilter === label;
                return (
                  <button key={label} onClick={() => setTaskFilter(label)} style={{
                    padding: '4px 12px', borderRadius: 999, border: 'none', fontSize: 12, fontWeight: 400,
                    cursor: 'pointer', fontFamily: 'var(--font)',
                    background: isActive ? colors.borderLight : 'transparent',
                    color: isActive ? colors.textPrimary : colors.textSecondary,
                  }}>{label} {taskCounts[label] ?? 0}</button>
                );
              })}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1.4fr 1fr 0.7fr', gap: 12, height: 38, alignItems: 'center', flex: 'none', borderBottom: `1px solid ${colors.borderLight}` }}>
              <span style={COL_HDR}>인플루언서</span><span style={COL_HDR}>캠페인</span><span style={COL_HDR}>단계</span><span style={{ ...COL_HDR, textAlign: 'center' }}>마감</span>
            </div>
            {filteredTasks.length === 0 ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: colors.textSecondary }}>이번 주 할 일이 없습니다</div>
            ) : (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                {visibleTasks.map((t, i) => (
                  <div key={`${t.participant_id}-${t.step}-${i}`} onClick={() => handleRowClick(t)} style={{
                    display: 'grid', gridTemplateColumns: '1.3fr 1.4fr 1fr 0.7fr', gap: 12, flex: 1, minHeight: 46, alignItems: 'center',
                    borderBottom: i < visibleTasks.length - 1 ? `1px solid ${colors.borderLight}` : 'none', cursor: 'pointer',
                  }} onMouseEnter={e => { e.currentTarget.style.background = colors.surfaceHover; }} onMouseLeave={e => { e.currentTarget.style.background = ''; }}>
                    <span style={{ ...CELL_CLIP, fontSize: 13, color: colors.textPrimary }}>{t.display_name}</span>
                    <span style={{ ...CELL_CLIP, fontSize: 13, color: colors.textSecondary }}>{formatCampaignName(t.campaign_name)}</span>
                    <span style={dotWrap}><span style={dotS(STEP_DOT[t.step] || '#CDD2D8')} /><span style={dotTxt}>{STEP_LABELS[t.step] || t.step}</span></span>
                    <span style={{ fontSize: 13, textAlign: 'center', fontVariantNumeric: 'tabular-nums', color: t.is_overdue ? '#C08030' : colors.textPrimary, fontWeight: 400 }}>{t.scheduled_date ? fmtDate(t.scheduled_date) : '—'}</span>
                  </div>
                ))}
              </div>
            )}
            <div style={FOOTER_STYLE}>
              {hiddenTaskCount > 0 ? (
                <button onClick={() => setShowAllTasks(!showAllTasks)} style={{ background: 'none', border: 'none', color: colors.textSecondary, fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'var(--font)' }}>
                  {showAllTasks ? '접기' : `더 보기 (${hiddenTaskCount}건)`}
                </button>
              ) : afterWeekCount > 0 ? (
                <span style={{ fontSize: 12, color: colors.textSecondary }}>이번 주 이후 {afterWeekCount}건</span>
              ) : null}
            </div>
          </DashCard>

          {/* [E] 지급 예정 */}
          <DashCard title="지급 예정">
            {paymentPending.length === 0 ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: colors.textSecondary }}>지급 예정 인플루언서가 없습니다</div>
            ) : (
              <>
                <div style={{ fontSize: 22, fontWeight: 500, color: colors.textPrimary, marginBottom: 8, fontVariantNumeric: 'tabular-nums', flex: 'none' }}>{formatKRW(paymentTotal)}</div>
                {paymentTotal > 0 && (
                  <div style={{ display: 'flex', gap: 2, height: 8, borderRadius: 4, overflow: 'hidden', marginBottom: 8, flex: 'none' }}>
                    {statusGroups.map(s => { const amt = statusAmounts[s] || 0; if (amt === 0) return null; return <div key={s} style={{ width: `${(amt / paymentTotal) * 100}%`, minWidth: 4, background: SETTLE_DOT[s], borderRadius: 4 }} />; })}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 12, marginBottom: 16, flex: 'none' }}>
                  {statusGroups.map(s => { const amt = statusAmounts[s] || 0; if (amt === 0) return null; return <span key={s} style={dotWrap}><span style={dotS(SETTLE_DOT[s])} /><span style={{ fontSize: 11, color: colors.textSecondary }}>{SETTLE_LABELS[s]} {formatKRW(amt)}</span></span>; })}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1.2fr 1.1fr', gap: 12, height: 38, alignItems: 'center', flex: 'none', borderBottom: `1px solid ${colors.borderLight}` }}>
                  <span style={COL_HDR}>인플루언서</span><span style={COL_HDR}>정산 상태</span><span style={{ ...COL_HDR, textAlign: 'right' }}>금액</span>
                </div>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                  {visiblePayments.map((t, i) => (
                    <div key={`${t.participant_id}-${i}`} style={{ display: 'grid', gridTemplateColumns: '1.3fr 1.2fr 1.1fr', gap: 12, flex: 1, minHeight: 42, alignItems: 'center', borderBottom: i < visiblePayments.length - 1 ? `1px solid ${colors.borderLight}` : 'none' }}>
                      <span style={{ ...CELL_CLIP, fontSize: 13, color: colors.textPrimary }}>{t.display_name}</span>
                      <span style={dotWrap}><span style={dotS(SETTLE_DOT[t.settlement_status || ''] || '#CDD2D8')} /><span style={dotTxt}>{SETTLE_LABELS[t.settlement_status || ''] || '—'}</span></span>
                      <span style={{ fontSize: 13, color: colors.textPrimary, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{formatKRW(t.fee ?? 0)}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
            <div style={FOOTER_STYLE}>
              {hiddenPaymentCount > 0 ? (
                <button onClick={() => setShowAllPayment(!showAllPayment)} style={{ background: 'none', border: 'none', color: colors.textSecondary, fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'var(--font)' }}>
                  {showAllPayment ? '접기' : `더 보기 (${hiddenPaymentCount}명)`}
                </button>
              ) : null}
            </div>
          </DashCard>
        </div>

        {/* ══ 3단: 이번 달 일정 / 최근 업로드 콘텐츠 ═══════════ */}
        <div className="dash-row3">
          {/* [G] 이번 달 일정 */}
          <DashCard
            title="이번 달 일정"
            right={<span style={{ fontSize: 12, fontWeight: 400, color: colors.textSecondary }}>{calMonthStr} · {monthEventCount}건</span>}
          >
            {/* Day headers */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', marginBottom: 6, flex: 'none' }}>
              {DAY_NAMES.map(d => (
                <div key={d} style={{ textAlign: 'center', fontSize: 11, fontWeight: 500, color: colors.textSecondary }}>{d}</div>
              ))}
            </div>

            {/* Calendar grid */}
            <div style={{
              display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)',
              gridAutoRows: 'minmax(76px, auto)', gap: 1,
              background: colors.border, border: `1px solid ${colors.border}`,
              borderRadius: 4, overflow: 'hidden',
              flex: 1,
            }}>
              {calGrid.flat().map((cell, ci) => {
                const isToday = cell.dateStr === todayStr;
                const isPast = cell.day !== null && cell.dateStr < todayStr;
                const bars = buildBars(cell.events);
                const MAX_BARS = 2;
                const visibleBars = bars.slice(0, MAX_BARS);
                const overflowCount = bars.length - MAX_BARS;
                const isPopoverOpen = dayPopover === cell.dateStr;

                return (
                  <div key={ci} style={{
                    padding: '5px 6px', overflow: 'hidden', position: 'relative',
                    background: isToday ? colors.borderLight : colors.surface,
                    opacity: isPast ? 0.4 : 1,
                  }}>
                    {cell.day !== null && (
                      <>
                        <div style={{ fontSize: 11, fontWeight: isToday ? 600 : 400, color: isToday ? colors.textPrimary : colors.textSecondary }}>
                          {cell.day}
                        </div>
                        {visibleBars.map((item, idx) => renderBar(item, idx))}
                        {overflowCount > 0 && (
                          <div
                            style={{ fontSize: 9, color: colors.textSecondary, marginTop: 2, cursor: 'pointer', paddingLeft: 5 }}
                            onClick={e => { e.stopPropagation(); setDayPopover(isPopoverOpen ? null : cell.dateStr); }}
                          >
                            외 {overflowCount}건
                          </div>
                        )}
                        {isPopoverOpen && (
                          <div ref={popoverRef} style={{
                            position: 'absolute', top: 'calc(100% - 4px)', left: 4, zIndex: 30,
                            background: '#FFFFFF', border: `1px solid ${colors.border}`, borderRadius: 8,
                            padding: '8px 4px', boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
                            minWidth: 180, maxWidth: 240,
                          }} onClick={e => e.stopPropagation()}>
                            {bars.map((item, idx) => renderBar(item, idx, true))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Legend */}
            {activeLegendTypes.length > 0 && (
              <div style={{ display: 'flex', gap: 12, marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                {activeLegendTypes.map(type => {
                  const cal = CAL_COLORS[type] || { bar: '#CDD2D8', bg: '#F4F5F7' };
                  return (
                    <span key={type} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ width: 12, height: 8, borderLeft: `2px solid ${cal.bar}`, background: cal.bg, borderRadius: '0 3px 3px 0' }} />
                      <span style={{ fontSize: 11, color: colors.textSecondary }}>{CAL_LABELS[type]}</span>
                    </span>
                  );
                })}
              </div>
            )}
          </DashCard>

          {/* [F] 최근 업로드 콘텐츠 */}
          <DashCard title="최근 업로드 콘텐츠" right={<span style={{ fontSize: 13, color: colors.textSecondary }}>이번 달 {thisMonthUploads}건</span>}>
            {recentUploads.length === 0 ? (
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, color: colors.textSecondary }}>업로드된 콘텐츠가 없습니다</div>
            ) : (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1.6fr 1.2fr 0.9fr 0.8fr', gap: 12, height: 38, alignItems: 'center', flex: 'none', borderBottom: `1px solid ${colors.borderLight}` }}>
                  <span style={COL_HDR}>인플루언서</span><span style={COL_HDR}>채널</span><span style={{ ...COL_HDR, textAlign: 'center' }}>업로드일</span><span style={{ ...COL_HDR, textAlign: 'center' }}>콘텐츠</span>
                </div>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                  {visibleUploads.map((u, i) => {
                    const ch = normalizeChannel(u.channel, u.published_url);
                    return (
                      <div key={`${u.participant_id}-${i}`} style={{ display: 'grid', gridTemplateColumns: '1.6fr 1.2fr 0.9fr 0.8fr', gap: 12, flex: 1, minHeight: 42, alignItems: 'center', borderBottom: i < visibleUploads.length - 1 ? `1px solid ${colors.borderLight}` : 'none' }}>
                        <span style={{ ...CELL_CLIP, fontSize: 13, color: colors.textPrimary }}>{u.display_name}</span>
                        <span style={dotWrap}><span style={dotS(ch.dot)} /><span style={dotTxt}>{ch.label}</span></span>
                        <span style={{ fontSize: 13, color: colors.textSecondary, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{fmtDate(u.uploaded_at)}</span>
                        <span style={{ textAlign: 'center' }}>
                          {u.published_url ? <a href={u.published_url} target="_blank" rel="noopener noreferrer" style={{ color: colors.textPrimary, textDecoration: 'none', fontSize: 12, borderBottom: '1px solid #C9CED4', paddingBottom: 1 }}>보기</a> : <span style={{ fontSize: 12, color: colors.textSecondary }}>—</span>}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            <div style={FOOTER_STYLE}>
              {hiddenUploadCount > 0 ? (
                <button onClick={() => setShowAllUploads(!showAllUploads)} style={{ background: 'none', border: 'none', color: colors.textSecondary, fontSize: 13, fontWeight: 500, cursor: 'pointer', fontFamily: 'var(--font)' }}>
                  {showAllUploads ? '접기' : `더 보기 (${hiddenUploadCount}건)`}
                </button>
              ) : null}
            </div>
          </DashCard>
        </div>

        {/* Empty state */}
        {data.activeCampaigns === 0 && data.totalParticipants === 0 && allTasks.length === 0 && (
          <div style={{ textAlign: 'center', padding: '60px 24px' }}>
            <p style={{ fontSize: 14, color: colors.textSecondary, marginBottom: 8 }}>아직 캠페인이 없습니다</p>
            <p style={{ fontSize: 13, color: colors.textSecondary }}>캠페인 관리에서 첫 캠페인을 만들어보세요</p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
