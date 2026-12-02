'use client';

import { useState, useEffect, useRef } from 'react';
import AppShell from '@/components/AppShell';
import { formatKRW } from '@/lib/helpers';
import { CHANNEL_LABELS, TAX_TYPE_LABELS, type Channel, type TaxType, type ContentFormatEntry, formatContentFormats } from '@/lib/types/influencer';
import { colors, typo, spacing, radii } from '@/lib/influencer/styles';
import { Toast } from '@/lib/influencer/ui';
import { calcTaxBreakdown, sumSettlements } from '@/lib/influencer/metrics';
import { daysBetween, formatDDay, getDDayStyle } from '@/lib/dday';

/* ── Types ──────────────────────────────────────────── */

interface SettlementRow {
  id: string;
  participant_id: string;
  participant_name: string;
  participant_handle: string | null;
  campaign_name: string;
  channel: string;
  gross_amount: number;
  tax_type: string | null;
  tax_rate: number | null;
  tax_amount: number | null;
  net_amount: number | null;
  income_tax_amount: number | null;
  local_tax_amount: number | null;
  payment_status: string;
  planned_date: string | null;
  planned_payment_date: string | null;
  paid_date: string | null;
  actual_paid_date: string | null;
  memo: string | null;
  revision_message: string | null;
  settlement_status: string | null;
  bank_name: string;
  bank_holder: string;
  business_name: string;
  real_name: string;
  published_url: string;
  content_formats: { format: string; count: number }[];
  ssn_masked: string | null;
  bank_account_masked: string | null;
  business_reg_masked: string | null;
  has_ssn: boolean;
  has_bank_account: boolean;
  has_business_reg: boolean;
  has_biz_reg_file: boolean;
  has_bank_book_copy: boolean;
  has_identity_doc: boolean;
  id_doc_path: string | null;
  id_doc_original_name: string | null;
  id_doc_uploaded_at: string | null;
  submitted_at: string | null;
  invoice_status: string | null;
}

type Tab = 'needs_review' | 'pending_payment' | 'completed' | 'all';

type ActionModal =
  | { type: 'revision_request'; settlementId: string; participantName: string }
  | { type: 'mark_paid'; settlementId: string; participantName: string; netAmount: number }
  | null;

/* ── Component ──────────────────────────────────────── */

export default function SettlementsClient() {
  const [tab, setTab] = useState<Tab>('needs_review');
  const [settlements, setSettlements] = useState<SettlementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [errorMsg, setErrorMsg] = useState('');
  const [detailRow, setDetailRow] = useState<SettlementRow | null>(null);
  const [toast, setToast] = useState('');
  const [actionModal, setActionModal] = useState<ActionModal>(null);
  const [revisionMessage, setRevisionMessage] = useState('');
  const [paidDate, setPaidDate] = useState(new Date().toISOString().slice(0, 10));
  const [paidMemo, setPaidMemo] = useState('');
  const mouseDownRef = useRef<EventTarget | null>(null);

  /* doc modals & popover */
  const [hoverDocId, setHoverDocId] = useState<string | null>(null);
  const [uploadModal, setUploadModal] = useState<{ settlementId: string; participantName: string; mode: 'upload' | 'replace' } | null>(null);
  const [previewModal, setPreviewModal] = useState<{ settlementId: string; participantName: string; url: string; filename: string } | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const directUploadRef = useRef<HTMLInputElement>(null);
  const [directUploadTarget, setDirectUploadTarget] = useState<{ settlementId: string; mode: 'upload' | 'replace' } | null>(null);
  const [excelDownloading, setExcelDownloading] = useState(false);

  const fetchData = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/influencer/settlements?unmask=true');
      const data = await res.json();
      setSettlements(Array.isArray(data) ? data : []);
    } catch {
      setSettlements([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchData(); }, []);

  /* ── Derived data ──────────────────────────────────── */

  const needsReviewRows = settlements.filter(r => r.payment_status === 'waiting');
  const pendingPaymentRows = settlements.filter(r => r.payment_status === 'confirmed' || r.payment_status === 'requested');
  const completedRows = settlements.filter(r => r.payment_status === 'paid');

  const toSumInput = (r: SettlementRow) => ({ gross_amount: r.gross_amount, net_amount: r.net_amount ?? undefined });
  const totalPendingPayment = sumSettlements(pendingPaymentRows.map(toSumInput), 'net');
  const totalCompleted = sumSettlements(completedRows.map(toSumInput), 'net');

  const tabCounts: Record<Tab, number> = {
    needs_review: needsReviewRows.length,
    pending_payment: pendingPaymentRows.length,
    completed: completedRows.length,
    all: settlements.length,
  };

  const currentRows = tab === 'needs_review' ? needsReviewRows
    : tab === 'pending_payment' ? pendingPaymentRows
    : tab === 'completed' ? completedRows
    : settlements;

  /* ── PII handlers ──────────────────────────────────── */


  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setToast(`${label} 복사됨`);
      setTimeout(() => setToast(''), 2000);
    });
  };

  /* ── Action handlers ───────────────────────────────── */

  const handleConfirm = async (settlementId: string) => {
    const res = await fetch('/api/influencer/settlements', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'confirm', settlement_id: settlementId }),
    });
    if (!res.ok) {
      const data = await res.json();
      setErrorMsg(data.error || '확인 처리 실패');
      setTimeout(() => setErrorMsg(''), 4000);
      return;
    }
    setToast('확인 완료 처리됨');
    setTimeout(() => setToast(''), 2000);
    setDetailRow(null);
    fetchData();
  };

  const handleRevisionRequest = async () => {
    if (!actionModal || actionModal.type !== 'revision_request') return;
    if (!revisionMessage.trim()) {
      setErrorMsg('수정 요청 메시지를 입력해주세요.');
      setTimeout(() => setErrorMsg(''), 3000);
      return;
    }
    const res = await fetch('/api/influencer/settlements', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'revision_request',
        settlement_id: actionModal.settlementId,
        revision_message: revisionMessage.trim(),
      }),
    });
    if (!res.ok) {
      const data = await res.json();
      setErrorMsg(data.error || '수정 요청 실패');
      setTimeout(() => setErrorMsg(''), 4000);
      return;
    }
    setToast('수정 요청 전송됨');
    setTimeout(() => setToast(''), 2000);
    setActionModal(null);
    setRevisionMessage('');
    setDetailRow(null);
    fetchData();
  };

  const handleMarkPaid = async () => {
    if (!actionModal || actionModal.type !== 'mark_paid') return;
    const res = await fetch('/api/influencer/settlements', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'mark_paid',
        settlement_id: actionModal.settlementId,
        actual_paid_date: paidDate,
        memo: paidMemo.trim() || undefined,
      }),
    });
    if (!res.ok) {
      const data = await res.json();
      setErrorMsg(data.error || '지급 완료 처리 실패');
      setTimeout(() => setErrorMsg(''), 4000);
      return;
    }
    setToast('지급 완료 처리됨');
    setTimeout(() => setToast(''), 2000);
    setActionModal(null);
    setPaidMemo('');
    setDetailRow(null);
    fetchData();
  };

  const handleBatchConfirm = async () => {
    const rows = needsReviewRows.filter(r => selected.has(r.id));
    if (rows.length === 0) return;
    if (!confirm(`${rows.length}건을 확인 완료로 처리하시겠습니까?`)) return;
    for (const r of rows) {
      await fetch('/api/influencer/settlements', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm', settlement_id: r.id }),
      });
    }
    setSelected(new Set());
    setToast(`${rows.length}건 확인 완료 처리됨`);
    setTimeout(() => setToast(''), 2000);
    fetchData();
  };

  const handleBatchMarkPaid = async () => {
    const rows = pendingPaymentRows.filter(r => selected.has(r.id));
    if (rows.length === 0) return;
    const today = new Date().toISOString().slice(0, 10);
    if (!confirm(`${rows.length}건을 지급 완료로 처리하시겠습니까?\n지급일: ${today}`)) return;
    for (const r of rows) {
      await fetch('/api/influencer/settlements', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_paid', settlement_id: r.id, actual_paid_date: today }),
      });
    }
    setSelected(new Set());
    setToast(`${rows.length}건 지급 완료 처리됨`);
    setTimeout(() => setToast(''), 2000);
    fetchData();
  };

  /* ── Excel download ──────────────────────────────────── */

  const handleExcelDownload = async (rows: SettlementRow[]) => {
    const targetIds = selected.size > 0 ? Array.from(selected) : rows.map(r => r.id);
    if (targetIds.length === 0) return;

    setExcelDownloading(true);
    try {
      const res = await fetch('/api/influencer/settlements/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settlement_ids: targetIds }),
      });

      if (!res.ok) {
        const d = await res.json();
        setErrorMsg(d.error || '다운로드 실패');
        setTimeout(() => setErrorMsg(''), 4000);
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const disp = res.headers.get('Content-Disposition');
      const m = disp?.match(/filename\*=UTF-8''(.+)/);
      a.download = m ? decodeURIComponent(m[1]) : '정산.xlsx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setToast('주민등록번호가 포함된 파일입니다. 사용 후 삭제해 주세요.');
      setTimeout(() => setToast(''), 5000);
    } catch {
      setErrorMsg('다운로드 중 오류 발생');
      setTimeout(() => setErrorMsg(''), 4000);
    } finally {
      setExcelDownloading(false);
    }
  };

  /* ── File download ─────────────────────────────────── */

  const handleDownloadFile = async (participantId: string, docType: string = 'biz_reg') => {
    const res = await fetch(`/api/influencer/settlements?action=file_url&participant_id=${participantId}&doc_type=${docType}`);
    const data = await res.json();
    if (data.url) window.open(data.url, '_blank');
    else { setToast('파일이 없습니다'); setTimeout(() => setToast(''), 2000); }
  };

  /* ── Doc handlers ──────────────────────────────────── */

  const handleViewDoc = async (settlementId: string, participantName: string) => {
    const res = await fetch(`/api/influencer/settlements/docs?settlement_id=${settlementId}&disposition=inline`);
    const data = await res.json();
    if (!data.url) { setToast('파일이 없습니다'); setTimeout(() => setToast(''), 2000); return; }
    setPreviewModal({ settlementId, participantName, url: data.url, filename: data.filename });
  };

  const handleDownloadDoc = async (settlementId: string) => {
    const res = await fetch(`/api/influencer/settlements/docs?settlement_id=${settlementId}&disposition=attachment`);
    const data = await res.json();
    if (!data.url) { setToast('파일이 없습니다'); setTimeout(() => setToast(''), 2000); return; }
    const a = document.createElement('a');
    a.href = data.url;
    a.download = data.filename || '신분증';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  };

  const handleUploadDoc = async () => {
    if (!uploadModal || !uploadFile) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      fd.append('settlement_id', uploadModal.settlementId);
      const method = uploadModal.mode === 'replace' ? 'PUT' : 'POST';
      const res = await fetch('/api/influencer/settlements/docs', { method, body: fd });
      if (res.ok) {
        setToast('신분증 등록 완료'); setTimeout(() => setToast(''), 2000);
        setUploadModal(null); setUploadFile(null); setUploadPreview(null);
        fetchData();
      } else {
        const d = await res.json();
        setErrorMsg(d.error || '업로드 실패'); setTimeout(() => setErrorMsg(''), 4000);
      }
    } finally { setUploading(false); }
  };

  const handleDirectFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !directUploadTarget) return;
    const ALLOWED = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!ALLOWED.includes(file.type)) {
      setErrorMsg('JPG, PNG, PDF 파일만 가능합니다.'); setTimeout(() => setErrorMsg(''), 3000); return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg('10MB 이하만 가능합니다.'); setTimeout(() => setErrorMsg(''), 3000); return;
    }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('settlement_id', directUploadTarget.settlementId);
    const method = directUploadTarget.mode === 'replace' ? 'PUT' : 'POST';
    try {
      const res = await fetch('/api/influencer/settlements/docs', { method, body: fd });
      if (res.ok) {
        setToast('신분증 등록 완료'); setTimeout(() => setToast(''), 2000);
        fetchData();
      } else {
        const d = await res.json();
        setErrorMsg(d.error || '업로드 실패'); setTimeout(() => setErrorMsg(''), 4000);
      }
    } catch {
      setErrorMsg('업로드 중 오류 발생'); setTimeout(() => setErrorMsg(''), 4000);
    }
    setDirectUploadTarget(null);
  };

  const handleDeleteDoc = async (settlementId: string) => {
    if (!confirm('신분증 파일을 삭제하시겠습니까?')) return;
    const res = await fetch('/api/influencer/settlements/docs', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settlement_id: settlementId }),
    });
    if (res.ok) {
      setToast('삭제 완료'); setTimeout(() => setToast(''), 2000);
      setPreviewModal(null); setDetailRow(null); fetchData();
    } else {
      const d = await res.json();
      setErrorMsg(d.error || '삭제 실패'); setTimeout(() => setErrorMsg(''), 4000);
    }
  };

  const handleBulkDownloadDocs = async (rows: SettlementRow[]) => {
    const targetIds = selected.size > 0 ? Array.from(selected) : rows.map(r => r.id);
    if (targetIds.length === 0) return;
    setBulkDownloading(true);
    try {
      const res = await fetch('/api/influencer/settlements/docs/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settlement_ids: targetIds }),
      });
      if (!res.ok) {
        const d = await res.json();
        setErrorMsg(d.error || '다운로드 실패'); setTimeout(() => setErrorMsg(''), 4000);
        if (d.total !== undefined && d.skipped !== undefined) {
          setToast(`${d.total}건 중 0건 다운로드 (미제출 ${d.skipped}건)`); setTimeout(() => setToast(''), 3000);
        }
        return;
      }
      const summary = res.headers.get('X-Download-Summary');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const disp = res.headers.get('Content-Disposition');
      const m = disp?.match(/filename\*=UTF-8''(.+)/);
      a.download = m ? decodeURIComponent(m[1]) : '정산증빙.zip';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (summary) {
        const s = JSON.parse(summary);
        setToast(s.skipped > 0 ? `${s.total}건 중 ${s.downloaded}건 다운로드 (미제출 ${s.skipped}건)` : `${s.downloaded}건 다운로드 완료`);
        setTimeout(() => setToast(''), 3000);
      }
    } finally { setBulkDownloading(false); }
  };

  /* ── Invoice status ────────────────────────────────── */

  const handleInvoiceStatusChange = async (id: string, status: string) => {
    await fetch('/api/influencer/settlements', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, invoice_status: status }),
    });
    fetchData();
    setDetailRow(prev => prev ? { ...prev, invoice_status: status } : null);
  };

  /* ── Selection ─────────────────────────────────────── */

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleSelectAll = (ids: string[]) => {
    const allSelected = ids.every(id => selected.has(id));
    if (allSelected) {
      setSelected(prev => { const next = new Set(prev); ids.forEach(id => next.delete(id)); return next; });
    } else {
      setSelected(prev => { const next = new Set(prev); ids.forEach(id => next.add(id)); return next; });
    }
  };

  /* ── Helpers ──────────────────────────────────────── */

  const fmtDate = (d: string | null) => d ? d.slice(0, 10) : '-';
  const taxLabel = (t: string | null) => t ? (TAX_TYPE_LABELS[t as TaxType] ?? t) : '-';
  const channelLabel = (c: string | null) => c ? (CHANNEL_LABELS[c as Channel] ?? c) : '';
  const displayRealName = (r: SettlementRow) => r.tax_type === 'business_income' ? (r.real_name || '-') : (r.business_name || '-');
  const isInvoiceType = (t: string | null) => t === 'tax_invoice' || t === 'tax_exempt_invoice';

  const getTaxDisplay = (r: SettlementRow) => {
    if (r.income_tax_amount != null && r.local_tax_amount != null) {
      return { incomeTax: r.income_tax_amount, localTax: r.local_tax_amount };
    }
    const tax = calcTaxBreakdown(r.gross_amount, r.tax_type || 'business_income');
    return { incomeTax: tax.incomeTax, localTax: tax.localTax };
  };

  const INVOICE_STATUS_LABELS: Record<string, string> = {
    pending: '발행 대기',
    received: '수취 완료',
    verified: '검증 완료',
  };

  const invoiceStatusColor = (s: string | null): string => {
    if (s === 'verified') return '#22c55e';
    if (s === 'received') return '#4A7DB5';
    return '#E6A817';
  };

  /* ── Styles ──────────────────────────────────────── */

  const cardBg: React.CSSProperties = {
    background: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radii.card,
    padding: '16px 20px',
  };

  const tabBtnStyle = (active: boolean): React.CSSProperties => ({
    padding: '8px 16px',
    border: 'none',
    borderBottom: active ? `2px solid ${colors.accent}` : '2px solid transparent',
    background: 'none',
    fontSize: 14,
    fontWeight: active ? 600 : 400,
    color: active ? colors.accent : colors.textMuted,
    cursor: 'pointer',
    fontFamily: 'var(--font)',
  });

  const btnSmall: React.CSSProperties = {
    padding: '4px 12px',
    background: 'none',
    border: `1px solid ${colors.border}`,
    borderRadius: radii.chip,
    fontSize: 12,
    cursor: 'pointer',
    color: colors.textSecondary,
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font)',
  };

  const btnPrimary: React.CSSProperties = {
    height: 36,
    padding: '0 16px',
    background: colors.accentDark,
    color: '#fff',
    border: 'none',
    borderRadius: radii.button,
    fontSize: 13.5,
    fontWeight: 550,
    cursor: 'pointer',
    fontFamily: 'var(--font)',
  };

  const btnDanger: React.CSSProperties = {
    ...btnSmall,
    color: '#DC2626',
    borderColor: '#FECACA',
  };

  const thStyle: React.CSSProperties = {
    fontSize: 12, fontWeight: 450, color: colors.textInfo,
    padding: '0 16px', textAlign: 'left', height: 40,
    borderBottom: `1px solid ${colors.border}`,
    background: '#F9FAFB',
    whiteSpace: 'nowrap',
  };

  const tdStyle: React.CSSProperties = {
    fontSize: 13, color: colors.textPrimary,
    padding: '0 16px', height: 56,
    borderBottom: `1px solid ${colors.border}`,
    verticalAlign: 'middle',
  };

  // Alignment helpers
  const thCenter: React.CSSProperties = { ...thStyle, textAlign: 'center' };
  const tdCenter: React.CSSProperties = { ...tdStyle, textAlign: 'center', fontVariantNumeric: 'tabular-nums' };
  const tdEllipsis: React.CSSProperties = { ...tdStyle, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

  // Column widths — fr 비율 기반 (체크박스 32px만 고정)
  // Spec: 32px 1.2fr 1.4fr 1fr 1fr 1fr 1.1fr 0.9fr 1fr (sum 8.6fr)
  const W9 = { check: 32, name: '13.5%', campaign: '15.8%', tax: '11.3%', fee: '11.3%', net: '11.3%', payDate: '12.4%', evidence: '10.2%', action: '11.3%' };
  // 7-col (no check/action): 1.2+1.4+1+1+1+0.9+1.1 = 7.6fr
  const W7 = { name: '15.8%', campaign: '18.4%', tax: '13.2%', fee: '13.2%', net: '13.2%', evidence: '11.8%', date: '14.5%' };
  // 7-col with status (no check/action): 1.2+1.4+1+1+1+1+1.1 = 7.7fr
  const W7s = { name: '15.6%', campaign: '18.2%', status: '13%', tax: '13%', fee: '13%', net: '13%', date: '14.3%' };

  const modalOverlay: React.CSSProperties = {
    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.3)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200,
  };

  const modalContent: React.CSSProperties = {
    background: colors.surface, borderRadius: radii.card, padding: spacing.cardPadding,
    width: 520, maxHeight: '85vh', overflowY: 'auto',
  };

  const detailRowStyle: React.CSSProperties = {
    display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
    padding: '6px 0', fontSize: 13, borderBottom: `1px solid ${colors.borderLight}`,
  };

  const detailLbl: React.CSSProperties = { color: colors.textInfo, flexShrink: 0 };
  const detailVal: React.CSSProperties = { color: colors.textPrimary, fontWeight: 500, textAlign: 'right' };

  /* ── Evidence helper ─────────────────────────────────── */

  const dotWS: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 7 };
  const dotS = (c: string): React.CSSProperties => ({ width: 7, height: 7, borderRadius: '50%', background: c, flex: 'none' });
  const dotTS: React.CSSProperties = { fontSize: 12, fontWeight: 400, color: colors.textPrimary, whiteSpace: 'nowrap' };
  const DOTS = { green: '#86C9A8', blue: '#8FAEE0', teal: '#7FC4CE', orange: '#F0B86E', gray: '#CDD2D8' };

  const popoverActionS: React.CSSProperties = { fontSize: 12, color: colors.textSecondary, cursor: 'pointer', whiteSpace: 'nowrap' };
  const popoverDotS: React.CSSProperties = { fontSize: 12, color: colors.textMuted, pointerEvents: 'none' };

  const EvidenceCell = ({ r, isFirstRow }: { r: SettlementRow; isFirstRow?: boolean }) => {
    if (isInvoiceType(r.tax_type)) {
      const dc = r.invoice_status === 'verified' ? DOTS.green : r.invoice_status === 'received' ? DOTS.teal : DOTS.orange;
      const label = r.invoice_status ? INVOICE_STATUS_LABELS[r.invoice_status] ?? r.invoice_status : '대기';
      return <span style={dotWS}><span style={dotS(dc)} /><span style={dotTS}>{label}</span></span>;
    }
    if (r.tax_type === 'business_income') {
      if (r.has_identity_doc) {
        const showPop = hoverDocId === r.id;
        return (
          <div
            style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}
            onMouseEnter={() => setHoverDocId(r.id)}
            onMouseLeave={() => setHoverDocId(null)}
          >
            <span style={dotWS}>
              <span style={dotS(DOTS.green)} /><span style={dotTS}>제출 완료</span>
            </span>
            {showPop && (
              <div style={{
                position: 'absolute',
                ...(isFirstRow
                  ? { top: '100%', paddingTop: 6 }
                  : { bottom: '100%', paddingBottom: 6 }),
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 2,
              }}>
                <div style={{
                  background: colors.surface,
                  border: '1px solid #CBD1D8',
                  borderRadius: 8,
                  padding: '6px 12px',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  whiteSpace: 'nowrap',
                }}>
                  <span style={popoverActionS} onClick={e => { e.stopPropagation(); setHoverDocId(null); handleViewDoc(r.id, r.participant_name); }}>보기</span>
                  <span style={popoverDotS}>·</span>
                  <span style={popoverActionS} onClick={e => { e.stopPropagation(); setHoverDocId(null); handleDownloadDoc(r.id); }}>받기</span>
                  <span style={popoverDotS}>·</span>
                  <span style={popoverActionS} onClick={e => { e.stopPropagation(); setHoverDocId(null); setDirectUploadTarget({ settlementId: r.id, mode: 'replace' }); directUploadRef.current?.click(); }}>교체</span>
                </div>
              </div>
            )}
          </div>
        );
      }
      return (
        <button
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            border: '1px dashed #C9CED4', borderRadius: 999, padding: '5px 12px',
            background: 'transparent', cursor: 'pointer', fontSize: 12, color: colors.textSecondary,
            lineHeight: 1,
          }}
          onClick={e => { e.stopPropagation(); setDirectUploadTarget({ settlementId: r.id, mode: 'upload' }); directUploadRef.current?.click(); }}
        >
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#F0B86E', flexShrink: 0 }} />
          올리기
        </button>
      );
    }
    return <span style={{ fontSize: 11, color: colors.textMuted }}>-</span>;
  };

  /** Payment date + D-day cell (2 lines, centered) */
  const PayDateCell = ({ date }: { date: string | null }) => {
    if (!date) return <span style={{ color: colors.textMuted }}>-</span>;
    const dd = daysBetween(null, date);
    const s = getDDayStyle(dd);
    return (
      <div style={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums', lineHeight: 1.4 }}>
        <div style={{ fontSize: 13 }}>{fmtDate(date)}</div>
        <div style={{ fontSize: 11.5, color: dd <= 0 ? '#B03F3B' : '#6E767E', fontWeight: s.weight }}>
          {formatDDay(dd)}
        </div>
      </div>
    );
  };

  /* ── Sub-components ────────────────────────────────── */

  const NameCell = ({ name, handle, channel }: { name: string; handle?: string | null; channel?: string | null }) => (
    <div>
      <div style={{ fontWeight: 500, color: name ? colors.textPrimary : colors.textMuted, lineHeight: 1.3 }}>
        {name || '(채널명 미입력)'}
      </div>
      <div style={{ fontSize: 11.5, color: colors.textMuted, marginTop: 1 }}>
        {[handle ? `@${handle}` : null, channel ? channelLabel(channel) : null].filter(Boolean).join(' · ') || ''}
      </div>
    </div>
  );

  const StatusBadge = ({ status }: { status: string }) => {
    const config: Record<string, { label: string; color: string; bg: string }> = {
      waiting: { label: '확인 필요', color: '#D97706', bg: '#FFFBEB' },
      confirmed: { label: '확인 완료', color: '#4A7DB5', bg: '#F0F4FA' },
      requested: { label: '지급 요청', color: '#7C3AED', bg: '#F5F3FF' },
      paid: { label: '지급 완료', color: '#22C55E', bg: '#F0FDF4' },
      on_hold: { label: '보류', color: '#DC2626', bg: '#FEF2F2' },
    };
    const c = config[status] || { label: status, color: colors.textMuted, bg: colors.grayBadgeBg };
    return (
      <span style={{
        display: 'inline-block', padding: '2px 8px', borderRadius: 4,
        fontSize: 11, fontWeight: 500, color: c.color, background: c.bg,
      }}>
        {c.label}
      </span>
    );
  };

  /* ── Detail Panel ──────────────────────────────────── */

  const renderDetailPanel = () => {
    if (!detailRow) return null;
    const r = detailRow;
    const taxInfo = getTaxDisplay(r);
    const isBusinessIncome = r.tax_type === 'business_income';
    const isTaxInvoice = r.tax_type === 'tax_invoice';
    const isTaxExempt = r.tax_type === 'tax_exempt_invoice';

    return (
      <div style={modalOverlay} onMouseDown={e => { mouseDownRef.current = e.target; }} onClick={e => { if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) setDetailRow(null); }}>
        <div style={modalContent}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>정산 상세</h2>
              <StatusBadge status={r.payment_status} />
            </div>
            <button style={{ background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: colors.textMuted, padding: '4px 8px' }} onClick={() => setDetailRow(null)}>&#10005;</button>
          </div>

          {/* Revision message */}
          {r.revision_message && (
            <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 6, padding: '8px 12px', marginBottom: 12, fontSize: 12.5, color: '#DC2626' }}>
              <strong>수정 요청:</strong> {r.revision_message}
            </div>
          )}

          {/* Basic info */}
          <div style={{ borderBottom: `1px solid ${colors.border}`, paddingBottom: 12, marginBottom: 12 }}>
            <div style={detailRowStyle}>
              <span style={detailLbl}>인플루언서</span>
              <span style={detailVal}>{r.participant_name}</span>
            </div>
            <div style={detailRowStyle}>
              <span style={detailLbl}>실명</span>
              <span style={detailVal}>{displayRealName(r)}</span>
            </div>
            <div style={detailRowStyle}>
              <span style={detailLbl}>캠페인</span>
              <span style={detailVal}>{r.campaign_name}</span>
            </div>
          </div>

          {/* Tax / amount section */}
          <div style={{ borderBottom: `1px solid ${colors.border}`, paddingBottom: 12, marginBottom: 12 }}>
            <div style={detailRowStyle}>
              <span style={detailLbl}>세금 방식</span>
              <span style={detailVal}>{taxLabel(r.tax_type)}</span>
            </div>
            <div style={detailRowStyle}>
              <span style={detailLbl}>고료(세전)</span>
              <span style={{ ...detailVal, fontVariantNumeric: 'tabular-nums' }}>{formatKRW(r.gross_amount)}</span>
            </div>
            {isBusinessIncome && (
              <>
                <div style={detailRowStyle}>
                  <span style={detailLbl}>소득세 (3%)</span>
                  <span style={{ ...detailVal, fontVariantNumeric: 'tabular-nums', color: '#DC2626' }}>-{formatKRW(taxInfo.incomeTax)}</span>
                </div>
                <div style={detailRowStyle}>
                  <span style={detailLbl}>지방소득세 (0.3%)</span>
                  <span style={{ ...detailVal, fontVariantNumeric: 'tabular-nums', color: '#DC2626' }}>-{formatKRW(taxInfo.localTax)}</span>
                </div>
              </>
            )}
            {isTaxInvoice && r.tax_amount != null && (
              <div style={detailRowStyle}>
                <span style={detailLbl}>부가세</span>
                <span style={{ ...detailVal, fontVariantNumeric: 'tabular-nums' }}>+{formatKRW(r.tax_amount)} ({r.tax_rate}%)</span>
              </div>
            )}
            {isTaxExempt && (
              <div style={detailRowStyle}>
                <span style={detailLbl}>부가세</span>
                <span style={detailVal}>면세 (0%)</span>
              </div>
            )}
            <div style={detailRowStyle}>
              <span style={detailLbl}>{isTaxInvoice ? '세금계산서 발행액' : isTaxExempt ? '계산서 발행액' : '실지급액'}</span>
              <span style={{ ...detailVal, fontVariantNumeric: 'tabular-nums', fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                {formatKRW(r.net_amount ?? r.gross_amount)}
                <button style={{ ...btnSmall, fontSize: 11, padding: '2px 8px' }} onClick={() => handleCopy(String(r.net_amount ?? r.gross_amount), '실지급액')}>복사</button>
              </span>
            </div>
          </div>

          {/* Bank info */}
          <div style={{ borderBottom: `1px solid ${colors.border}`, paddingBottom: 12, marginBottom: 12 }}>
            <div style={detailRowStyle}>
              <span style={detailLbl}>은행</span>
              <span style={detailVal}>{r.bank_name || '-'}</span>
            </div>
            <div style={detailRowStyle}>
              <span style={detailLbl}>계좌번호</span>
              <span style={{ ...detailVal, display: 'flex', alignItems: 'center', gap: 6 }}>
                {r.bank_account_masked ? (
                  <>
                    <span>{r.bank_account_masked}</span>
                    <button style={{ ...btnSmall, fontSize: 12, padding: '4px 12px' }} onClick={() => handleCopy(r.bank_account_masked!, '계좌번호')}>복사</button>
                  </>
                ) : '-'}
              </span>
            </div>
            <div style={detailRowStyle}>
              <span style={detailLbl}>예금주</span>
              <span style={detailVal}>{r.bank_holder || '-'}</span>
            </div>
          </div>

          {/* Content / dates */}
          <div style={{ borderBottom: `1px solid ${colors.border}`, paddingBottom: 12, marginBottom: 12 }}>
            {r.content_formats && r.content_formats.length > 0 && (
              <div style={detailRowStyle}>
                <span style={detailLbl}>콘텐츠</span>
                <span style={{ ...detailVal, display: 'flex', alignItems: 'center', gap: 6 }}>
                  {formatContentFormats(r.content_formats as ContentFormatEntry[])}
                  {r.published_url && (
                    <a href={r.published_url} target="_blank" rel="noopener noreferrer" style={{ color: colors.accent, fontSize: 12 }}>[보기]</a>
                  )}
                </span>
              </div>
            )}
            <div style={detailRowStyle}>
              <span style={detailLbl}>제출일</span>
              <span style={{ ...detailVal, fontVariantNumeric: 'tabular-nums' }}>{fmtDate(r.submitted_at)}</span>
            </div>
            {r.planned_payment_date && (() => {
              const dd = daysBetween(null, r.planned_payment_date);
              return (
                <div style={detailRowStyle}>
                  <span style={detailLbl}>지급예정일</span>
                  <span style={{ ...detailVal, fontVariantNumeric: 'tabular-nums', display: 'flex', alignItems: 'center', gap: 6 }}>
                    {fmtDate(r.planned_payment_date)}
                    <span style={{ fontSize: 11.5, color: dd <= 0 ? '#B03F3B' : '#6E767E', fontWeight: dd <= 0 ? 550 : 450 }}>{formatDDay(dd)}</span>
                  </span>
                </div>
              );
            })()}
            {(r.actual_paid_date || r.paid_date) && (
              <div style={detailRowStyle}>
                <span style={detailLbl}>실지급일</span>
                <span style={{ ...detailVal, fontVariantNumeric: 'tabular-nums' }}>{fmtDate(r.actual_paid_date || r.paid_date)}</span>
              </div>
            )}
            {r.memo && (
              <div style={detailRowStyle}>
                <span style={detailLbl}>메모</span>
                <span style={detailVal}>{r.memo}</span>
              </div>
            )}
          </div>

          {/* Invoice status */}
          {isInvoiceType(r.tax_type) && (
            <div style={{ borderBottom: `1px solid ${colors.border}`, paddingBottom: 12, marginBottom: 12 }}>
              <div style={detailRowStyle}>
                <span style={detailLbl}>{r.tax_type === 'tax_invoice' ? '세금계산서' : '계산서'} 상태</span>
                <span style={{ ...detailVal, display: 'flex', alignItems: 'center', gap: 8 }}>
                  {(() => {
                    const dc = r.invoice_status === 'verified' ? DOTS.green : r.invoice_status === 'received' ? DOTS.teal : DOTS.orange;
                    const label = r.invoice_status ? INVOICE_STATUS_LABELS[r.invoice_status] ?? r.invoice_status : '발행 대기';
                    return <span style={dotWS}><span style={dotS(dc)} /><span style={dotTS}>{label}</span></span>;
                  })()}
                  <select
                    style={{ ...btnSmall, padding: '2px 8px', fontSize: 11 }}
                    value={r.invoice_status ?? 'pending'}
                    onChange={e => handleInvoiceStatusChange(r.id, e.target.value)}
                  >
                    <option value="pending">발행 대기</option>
                    <option value="received">수취 완료</option>
                    <option value="verified">검증 완료</option>
                  </select>
                </span>
              </div>
            </div>
          )}

          {/* Attachments */}
          {(r.has_biz_reg_file || r.has_bank_book_copy || r.has_identity_doc || r.tax_type === 'business_income') && (
            <div style={{ borderBottom: `1px solid ${colors.border}`, paddingBottom: 12, marginBottom: 12 }}>
              {r.has_biz_reg_file && (
                <div style={detailRowStyle}>
                  <span style={detailLbl}>사업자등록증</span>
                  <button style={btnSmall} onClick={() => handleDownloadFile(r.participant_id, 'biz_reg')}>다운로드</button>
                </div>
              )}
              {r.has_bank_book_copy && (
                <div style={detailRowStyle}>
                  <span style={detailLbl}>통장 사본</span>
                  <button style={btnSmall} onClick={() => handleDownloadFile(r.participant_id, 'bank_book_copy')}>다운로드</button>
                </div>
              )}
              {r.tax_type === 'business_income' && (
                <div style={detailRowStyle}>
                  <span style={detailLbl}>신분증 사본</span>
                  {r.has_identity_doc ? (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button style={btnSmall} onClick={() => handleViewDoc(r.id, r.participant_name)}>미리보기</button>
                      <button style={btnSmall} onClick={() => handleDownloadDoc(r.id)}>다운로드</button>
                      <button style={btnSmall} onClick={() => { setDirectUploadTarget({ settlementId: r.id, mode: 'replace' }); directUploadRef.current?.click(); }}>교체</button>
                      <button style={{ ...btnSmall, color: '#C08030' }} onClick={() => handleDeleteDoc(r.id)}>삭제</button>
                    </div>
                  ) : (
                    <button style={btnSmall} onClick={() => { setDirectUploadTarget({ settlementId: r.id, mode: 'upload' }); directUploadRef.current?.click(); }}>등록하기</button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Actions */}
          <div style={{ marginTop: 16, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <div style={{ display: 'flex', gap: 8 }}>
              {r.payment_status === 'waiting' && (
                <>
                  <button style={btnDanger} onClick={() => { setActionModal({ type: 'revision_request', settlementId: r.id, participantName: r.participant_name }); }}>
                    수정 요청
                  </button>
                  <button style={btnPrimary} onClick={() => handleConfirm(r.id)}>
                    확인 완료
                  </button>
                </>
              )}
              {(r.payment_status === 'confirmed' || r.payment_status === 'requested') && (
                <button style={btnPrimary} onClick={() => {
                  setPaidDate(new Date().toISOString().slice(0, 10));
                  setPaidMemo('');
                  setActionModal({ type: 'mark_paid', settlementId: r.id, participantName: r.participant_name, netAmount: r.net_amount ?? r.gross_amount });
                }}>
                  지급 완료 처리
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  /* ── Action Modals ─────────────────────────────────── */

  const renderActionModal = () => {
    if (!actionModal) return null;

    if (actionModal.type === 'revision_request') {
      return (
        <div style={modalOverlay} onClick={e => { if (e.target === e.currentTarget) { setActionModal(null); setRevisionMessage(''); } }}>
          <div style={{ ...modalContent, width: 440 }}>
            <h3 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 12px' }}>수정 요청</h3>
            <p style={{ fontSize: 13, color: colors.textSecondary, margin: '0 0 12px' }}>
              {actionModal.participantName}님에게 정산 정보 수정을 요청합니다.
            </p>
            <textarea
              value={revisionMessage}
              onChange={e => setRevisionMessage(e.target.value)}
              placeholder="수정이 필요한 항목을 구체적으로 입력해주세요."
              style={{
                width: '100%', minHeight: 80, padding: 10, fontSize: 13,
                border: `1px solid ${colors.border}`, borderRadius: 6,
                fontFamily: 'var(--font)', resize: 'vertical',
              }}
            />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
              <button style={btnSmall} onClick={() => { setActionModal(null); setRevisionMessage(''); }}>취소</button>
              <button style={{ ...btnPrimary, background: '#DC2626', height: 32, fontSize: 13 }} onClick={handleRevisionRequest}>
                수정 요청 전송
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (actionModal.type === 'mark_paid') {
      return (
        <div style={modalOverlay} onClick={e => { if (e.target === e.currentTarget) { setActionModal(null); setPaidMemo(''); } }}>
          <div style={{ ...modalContent, width: 440 }}>
            <h3 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 12px' }}>지급 완료 처리</h3>
            <p style={{ fontSize: 13, color: colors.textSecondary, margin: '0 0 12px' }}>
              {actionModal.participantName} — {formatKRW(actionModal.netAmount)}
            </p>
            <div style={{ marginBottom: 10 }}>
              <label style={{ fontSize: 12, color: colors.textInfo, display: 'block', marginBottom: 4 }}>실지급일</label>
              <input
                type="date"
                value={paidDate}
                onChange={e => setPaidDate(e.target.value)}
                style={{
                  padding: '6px 10px', fontSize: 13, border: `1px solid ${colors.border}`,
                  borderRadius: 6, fontFamily: 'var(--font)',
                }}
              />
            </div>
            <div style={{ marginBottom: 10 }}>
              <label style={{ fontSize: 12, color: colors.textInfo, display: 'block', marginBottom: 4 }}>메모 (선택)</label>
              <textarea
                value={paidMemo}
                onChange={e => setPaidMemo(e.target.value)}
                placeholder="지급 관련 메모"
                style={{
                  width: '100%', minHeight: 60, padding: 10, fontSize: 13,
                  border: `1px solid ${colors.border}`, borderRadius: 6,
                  fontFamily: 'var(--font)', resize: 'vertical',
                }}
              />
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
              <button style={btnSmall} onClick={() => { setActionModal(null); setPaidMemo(''); }}>취소</button>
              <button style={btnPrimary} onClick={handleMarkPaid}>지급 완료</button>
            </div>
          </div>
        </div>
      );
    }

    return null;
  };

  /* ── Tab 1: 확인 필요 ──────────────────────────────── */

  const renderNeedsReview = () => {
    const rows = needsReviewRows;
    const ids = rows.map(r => r.id);
    const allSel = ids.length > 0 && ids.every(id => selected.has(id));

    return (
      <>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, justifyContent: 'flex-end' }}>
          <button style={btnPrimary} onClick={handleBatchConfirm} disabled={selected.size === 0}>
            선택 확인완료 ({selected.size})
          </button>
        </div>
        {rows.length === 0 ? (
          <div style={{ ...cardBg, textAlign: 'center', padding: '48px 24px' }}>
            <p style={{ fontSize: 14, color: colors.textSecondary, marginBottom: 4 }}>확인 대기 건이 없습니다</p>
            <p style={{ fontSize: 12, color: colors.textMuted }}>인플루언서가 정산 정보를 제출하면 여기에 표시됩니다</p>
          </div>
        ) : (
          <div style={{ ...cardBg, overflow: 'visible' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
              <colgroup>
                <col style={{ width: W9.check }} />
                <col style={{ width: W9.name }} />
                <col style={{ width: W9.campaign }} />
                <col style={{ width: W9.tax }} />
                <col style={{ width: W9.fee }} />
                <col style={{ width: W9.net }} />
                <col style={{ width: W9.evidence }} />
                <col style={{ width: W9.payDate }} />
                <col style={{ width: W9.action }} />
              </colgroup>
              <thead>
                <tr>
                  <th style={thCenter}>
                    <input type="checkbox" checked={allSel} onChange={() => toggleSelectAll(ids)} />
                  </th>
                  <th style={thStyle}>인플루언서</th>
                  <th style={thStyle}>캠페인</th>
                  <th style={thCenter}>세금방식</th>
                  <th style={thCenter}>고료</th>
                  <th style={thCenter}>실지급액</th>
                  <th style={thCenter}>신분증</th>
                  <th style={thCenter}>제출일</th>
                  <th style={thCenter}>처리</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setDetailRow(r)}>
                    <td style={tdCenter} onClick={e => e.stopPropagation()}>
                      <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggleSelect(r.id)} />
                    </td>
                    <td style={tdStyle}><NameCell name={r.participant_name} handle={r.participant_handle} channel={r.channel} /></td>
                    <td style={tdEllipsis}>{r.campaign_name.replace(/\s*캠페인$/, '')}</td>
                    <td style={{ ...tdCenter, fontVariantNumeric: undefined }}>{taxLabel(r.tax_type)}</td>
                    <td style={tdCenter}>{formatKRW(r.gross_amount)}</td>
                    <td style={{ ...tdCenter, fontWeight: 500 }}>{formatKRW(r.net_amount ?? r.gross_amount)}</td>
                    <td style={{ ...tdCenter, overflow: 'visible' }}><EvidenceCell r={r} isFirstRow={i === 0} /></td>
                    <td style={tdCenter}>{fmtDate(r.submitted_at)}</td>
                    <td style={tdCenter} onClick={e => e.stopPropagation()}>
                      <button style={{ ...btnPrimary, height: 28, fontSize: 12, padding: '0 10px', whiteSpace: 'nowrap' }} onClick={() => handleConfirm(r.id)}>확인</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  };

  /* ── Tab 2: 지급 대기 ──────────────────────────────── */

  const renderPendingPayment = () => {
    const rows = pendingPaymentRows;
    const ids = rows.map(r => r.id);
    const allSel = ids.length > 0 && ids.every(id => selected.has(id));

    return (
      <>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12, justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btnSmall} onClick={() => handleBulkDownloadDocs(rows)} disabled={bulkDownloading}>신분증 일괄 다운로드</button>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btnSmall} onClick={() => handleExcelDownload(rows)} disabled={excelDownloading}>엑셀 다운로드</button>
            <button style={btnPrimary} onClick={handleBatchMarkPaid} disabled={selected.size === 0}>
              선택 지급완료 ({selected.size})
            </button>
          </div>
        </div>
        {rows.length === 0 ? (
          <div style={{ ...cardBg, textAlign: 'center', padding: '48px 24px' }}>
            <p style={{ fontSize: 14, color: colors.textSecondary, marginBottom: 4 }}>지급 대기 건이 없습니다</p>
            <p style={{ fontSize: 12, color: colors.textMuted }}>확인 완료 후 지급 대기 건이 여기에 표시됩니다</p>
          </div>
        ) : (
          <div style={{ ...cardBg, overflow: 'visible' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
              <colgroup>
                <col style={{ width: W9.check }} />
                <col style={{ width: W9.name }} />
                <col style={{ width: W9.campaign }} />
                <col style={{ width: W9.tax }} />
                <col style={{ width: W9.fee }} />
                <col style={{ width: W9.net }} />
                <col style={{ width: W9.payDate }} />
                <col style={{ width: W9.evidence }} />
                <col style={{ width: W9.action }} />
              </colgroup>
              <thead>
                <tr>
                  <th style={thCenter}>
                    <input type="checkbox" checked={allSel} onChange={() => toggleSelectAll(ids)} />
                  </th>
                  <th style={thStyle}>인플루언서</th>
                  <th style={thStyle}>캠페인</th>
                  <th style={thCenter}>세금방식</th>
                  <th style={thCenter}>고료</th>
                  <th style={thCenter}>실지급액</th>
                  <th style={thCenter}>지급예정일</th>
                  <th style={thCenter}>신분증</th>
                  <th style={thCenter}>처리</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const missingDoc = r.tax_type === 'business_income' && !r.has_identity_doc;
                  return (
                    <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setDetailRow(r)}>
                      <td style={tdCenter} onClick={e => e.stopPropagation()}>
                        <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggleSelect(r.id)} />
                      </td>
                      <td style={tdStyle}><NameCell name={r.participant_name} handle={r.participant_handle} channel={r.channel} /></td>
                      <td style={tdEllipsis}>{r.campaign_name.replace(/\s*캠페인$/, '')}</td>
                      <td style={{ ...tdCenter, fontVariantNumeric: undefined }}>{taxLabel(r.tax_type)}</td>
                      <td style={tdCenter}>{formatKRW(r.gross_amount)}</td>
                      <td style={{ ...tdCenter, fontWeight: 500 }}>{formatKRW(r.net_amount ?? r.gross_amount)}</td>
                      <td style={tdCenter}><PayDateCell date={r.planned_payment_date} /></td>
                      <td style={{ ...tdCenter, overflow: 'visible' }}><EvidenceCell r={r} isFirstRow={i === 0} /></td>
                      <td style={tdCenter} onClick={e => e.stopPropagation()}>
                        <button
                          style={{ ...btnPrimary, height: 28, fontSize: 12, padding: '0 10px', whiteSpace: 'nowrap', ...(missingDoc ? { opacity: 0.4, cursor: 'not-allowed' } : {}) }}
                          disabled={missingDoc}
                          title={missingDoc ? '신분증 미제출 — 지급 불가' : undefined}
                          onClick={() => {
                            setPaidDate(new Date().toISOString().slice(0, 10));
                            setPaidMemo('');
                            setActionModal({ type: 'mark_paid', settlementId: r.id, participantName: r.participant_name, netAmount: r.net_amount ?? r.gross_amount });
                          }}
                        >지급완료</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  };

  /* ── Tab 3: 지급 완료 ──────────────────────────────── */

  const renderCompleted = () => {
    const rows = completedRows;
    return (
      <>
        {rows.length === 0 ? (
          <div style={{ ...cardBg, textAlign: 'center', padding: '48px 24px' }}>
            <p style={{ fontSize: 14, color: colors.textSecondary, marginBottom: 4 }}>완료된 정산이 없습니다</p>
            <p style={{ fontSize: 12, color: colors.textMuted }}>지급 완료 처리된 정산이 여기에 표시됩니다</p>
          </div>
        ) : (
          <div style={{ ...cardBg, overflow: 'visible' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
              <colgroup>
                <col style={{ width: W7.name }} />
                <col style={{ width: W7.campaign }} />
                <col style={{ width: W7.tax }} />
                <col style={{ width: W7.fee }} />
                <col style={{ width: W7.net }} />
                <col style={{ width: W7.evidence }} />
                <col style={{ width: W7.date }} />
              </colgroup>
              <thead>
                <tr>
                  <th style={thStyle}>인플루언서</th>
                  <th style={thStyle}>캠페인</th>
                  <th style={thCenter}>세금방식</th>
                  <th style={thCenter}>고료</th>
                  <th style={thCenter}>실지급액</th>
                  <th style={thCenter}>신분증</th>
                  <th style={thCenter}>지급일</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setDetailRow(r)}>
                    <td style={tdStyle}><NameCell name={r.participant_name} handle={r.participant_handle} channel={r.channel} /></td>
                    <td style={tdEllipsis}>{r.campaign_name.replace(/\s*캠페인$/, '')}</td>
                    <td style={{ ...tdCenter, fontVariantNumeric: undefined }}>{taxLabel(r.tax_type)}</td>
                    <td style={tdCenter}>{formatKRW(r.gross_amount)}</td>
                    <td style={{ ...tdCenter, fontWeight: 500 }}>{formatKRW(r.net_amount ?? r.gross_amount)}</td>
                    <td style={{ ...tdCenter, overflow: 'visible' }}><EvidenceCell r={r} isFirstRow={i === 0} /></td>
                    <td style={tdCenter}>{fmtDate(r.actual_paid_date || r.paid_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  };

  /* ── Tab 4: 전체 ───────────────────────────────────── */

  const renderAll = () => {
    const rows = settlements;
    return (
      <>
        {rows.length === 0 ? (
          <div style={{ ...cardBg, textAlign: 'center', padding: '48px 24px' }}>
            <p style={{ fontSize: 14, color: colors.textSecondary }}>정산 데이터가 없습니다</p>
          </div>
        ) : (
          <div style={{ ...cardBg, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
              <colgroup>
                <col style={{ width: W7s.name }} />
                <col style={{ width: W7s.campaign }} />
                <col style={{ width: W7s.status }} />
                <col style={{ width: W7s.tax }} />
                <col style={{ width: W7s.fee }} />
                <col style={{ width: W7s.net }} />
                <col style={{ width: W7s.date }} />
              </colgroup>
              <thead>
                <tr>
                  <th style={thStyle}>인플루언서</th>
                  <th style={thStyle}>캠페인</th>
                  <th style={thCenter}>상태</th>
                  <th style={thCenter}>세금방식</th>
                  <th style={thCenter}>고료</th>
                  <th style={thCenter}>실지급액</th>
                  <th style={thCenter}>날짜</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setDetailRow(r)}>
                    <td style={tdStyle}><NameCell name={r.participant_name} handle={r.participant_handle} channel={r.channel} /></td>
                    <td style={tdEllipsis}>{r.campaign_name.replace(/\s*캠페인$/, '')}</td>
                    <td style={tdCenter}><StatusBadge status={r.payment_status} /></td>
                    <td style={{ ...tdCenter, fontVariantNumeric: undefined }}>{taxLabel(r.tax_type)}</td>
                    <td style={tdCenter}>{formatKRW(r.gross_amount)}</td>
                    <td style={{ ...tdCenter, fontWeight: 500 }}>{formatKRW(r.net_amount ?? r.gross_amount)}</td>
                    <td style={tdCenter}>
                      {r.payment_status === 'paid' ? fmtDate(r.actual_paid_date || r.paid_date) : fmtDate(r.submitted_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  };

  /* ── Render ──────────────────────────────────────── */

  return (
    <AppShell showFilter={false}>
      <div>
        {errorMsg && (
          <div style={{ background: '#FEE2E2', color: '#DC2626', padding: '8px 16px', borderRadius: radii.button, marginBottom: 12, fontSize: 13 }}>{errorMsg}</div>
        )}

        {toast && <Toast message={toast} />}

        <h1 style={{ ...typo.pageTitle, color: colors.textPrimary, margin: 0, marginBottom: spacing.gap }}>정산 관리</h1>

        {/* KPI Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14, marginBottom: 20 }}>
          <div style={{ ...cardBg, minHeight: 100 }}>
            <div style={{ fontSize: 12, fontWeight: 450, color: colors.textInfo, marginBottom: 6 }}>제출 확인</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: needsReviewRows.length > 0 ? '#D97706' : colors.textPrimary, lineHeight: 1.2 }}>
              {needsReviewRows.length}<span style={{ fontSize: 13, fontWeight: 400, color: colors.textInfo, marginLeft: 2 }}>건</span>
            </div>
            <div style={{ fontSize: 13, color: colors.textInfo, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
              {formatKRW(sumSettlements(needsReviewRows.map(toSumInput), 'net'))}
            </div>
          </div>
          <div style={{ ...cardBg, minHeight: 100 }}>
            <div style={{ fontSize: 12, fontWeight: 450, color: colors.textInfo, marginBottom: 6 }}>지급 대기</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: colors.textPrimary, lineHeight: 1.2 }}>
              {pendingPaymentRows.length}<span style={{ fontSize: 13, fontWeight: 400, color: colors.textInfo, marginLeft: 2 }}>건</span>
            </div>
            <div style={{ fontSize: 13, color: colors.textInfo, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
              {formatKRW(totalPendingPayment)}
            </div>
            {(() => {
              const nextDate = pendingPaymentRows.map(r => r.planned_payment_date).filter(Boolean).sort()[0];
              if (!nextDate) return null;
              return (
                <div style={{ fontSize: 11.5, color: colors.textMuted, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
                  지급 예정 {nextDate.slice(5, 7)}/{nextDate.slice(8, 10)}
                </div>
              );
            })()}
          </div>
          <div style={{ ...cardBg, minHeight: 100 }}>
            <div style={{ fontSize: 12, fontWeight: 450, color: colors.textInfo, marginBottom: 6 }}>지급 완료</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: colors.textPrimary, lineHeight: 1.2 }}>
              {completedRows.length}<span style={{ fontSize: 13, fontWeight: 400, color: colors.textInfo, marginLeft: 2 }}>건</span>
            </div>
            <div style={{ fontSize: 13, color: colors.textInfo, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
              {formatKRW(totalCompleted)}
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div style={{ borderBottom: `1px solid ${colors.border}`, marginBottom: 16, display: 'flex', gap: 4 }}>
          {([
            ['needs_review', '제출 확인'],
            ['pending_payment', '지급 대기'],
            ['completed', '지급 완료'],
            ['all', '전체'],
          ] as [Tab, string][]).map(([key, label]) => (
            <button
              key={key}
              style={tabBtnStyle(tab === key)}
              onClick={() => { setTab(key); setSelected(new Set()); }}
            >
              {label} ({tabCounts[key]})
            </button>
          ))}
        </div>

        {loading ? (
          <p style={{ color: colors.textMuted }}>로딩 중...</p>
        ) : (
          <>
            {tab === 'needs_review' && renderNeedsReview()}
            {tab === 'pending_payment' && renderPendingPayment()}
            {tab === 'completed' && renderCompleted()}
            {tab === 'all' && renderAll()}
          </>
        )}

        {renderDetailPanel()}
        {renderActionModal()}

        {/* Upload modal */}
        {uploadModal && (
          <div style={modalOverlay} onClick={e => { if (e.target === e.currentTarget) { setUploadModal(null); setUploadFile(null); setUploadPreview(null); } }}>
            <div style={{ ...modalContent, width: 440 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <h3 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>
                  {uploadModal.mode === 'replace' ? '신분증 교체' : '신분증 등록'}
                </h3>
                <button style={{ background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: colors.textMuted, padding: '4px 8px' }} onClick={() => { setUploadModal(null); setUploadFile(null); setUploadPreview(null); }}>&#10005;</button>
              </div>
              <p style={{ fontSize: 13, color: colors.textSecondary, margin: '0 0 16px' }}>{uploadModal.participantName}</p>

              <div
                style={{
                  border: `2px dashed ${colors.border}`, borderRadius: 8, padding: '24px 16px',
                  textAlign: 'center', cursor: 'pointer', marginBottom: 12,
                  background: uploadFile ? '#F0FDF4' : undefined,
                }}
                onClick={() => {
                  const inp = document.createElement('input');
                  inp.type = 'file';
                  inp.accept = '.jpg,.jpeg,.png,.pdf';
                  inp.onchange = (ev) => {
                    const f = (ev.target as HTMLInputElement).files?.[0];
                    if (!f) return;
                    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(f.type)) {
                      setErrorMsg('JPG, PNG, PDF 파일만 업로드 가능합니다.'); setTimeout(() => setErrorMsg(''), 3000); return;
                    }
                    if (f.size > 10 * 1024 * 1024) {
                      setErrorMsg('파일 크기는 10MB 이하만 가능합니다.'); setTimeout(() => setErrorMsg(''), 3000); return;
                    }
                    setUploadFile(f);
                    if (f.type.startsWith('image/')) {
                      setUploadPreview(URL.createObjectURL(f));
                    } else {
                      setUploadPreview(null);
                    }
                  };
                  inp.click();
                }}
              >
                {uploadFile ? (
                  <span style={{ fontSize: 13, color: colors.textPrimary }}>{uploadFile.name}</span>
                ) : (
                  <>
                    <p style={{ fontSize: 13, color: colors.textSecondary, margin: '0 0 4px' }}>클릭하여 파일 선택</p>
                    <p style={{ fontSize: 11, color: colors.textMuted, margin: 0 }}>JPG, PNG, PDF / 10MB 이하</p>
                  </>
                )}
              </div>

              {uploadPreview && (
                <div style={{ marginBottom: 12, textAlign: 'center' }}>
                  <img src={uploadPreview} alt="미리보기" style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 6 }} />
                </div>
              )}

              {uploadFile && !uploadPreview && uploadFile.type === 'application/pdf' && (
                <div style={{ marginBottom: 12, textAlign: 'center', padding: 16, background: '#F9FAFB', borderRadius: 6 }}>
                  <span style={{ fontSize: 24 }}>PDF</span>
                  <p style={{ fontSize: 12, color: colors.textSecondary, margin: '4px 0 0' }}>{uploadFile.name}</p>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button style={btnSmall} onClick={() => { setUploadModal(null); setUploadFile(null); setUploadPreview(null); }}>취소</button>
                <button style={btnPrimary} onClick={handleUploadDoc} disabled={!uploadFile || uploading}>
                  {uploading ? '등록 중...' : '등록하기'}
                </button>
              </div>

              <p style={{ fontSize: 11, color: colors.textMuted, marginTop: 12, textAlign: 'center' }}>
                업로드가 끝나면 PC에 내려받은 원본 파일을 삭제해 주세요.
              </p>
            </div>
          </div>
        )}

        {/* Preview modal */}
        {previewModal && (
          <div style={modalOverlay} onClick={e => { if (e.target === e.currentTarget) setPreviewModal(null); }}>
            <div style={{ ...modalContent, width: 560 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <h3 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>신분증 미리보기</h3>
                <button style={{ background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: colors.textMuted, padding: '4px 8px' }} onClick={() => setPreviewModal(null)}>&#10005;</button>
              </div>
              <p style={{ fontSize: 13, color: colors.textSecondary, margin: '0 0 16px' }}>{previewModal.participantName}</p>

              <div style={{ marginBottom: 16, textAlign: 'center', background: '#F9FAFB', borderRadius: 6, overflow: 'hidden' }}>
                {previewModal.url.match(/\.pdf/i) ? (
                  <iframe src={previewModal.url} style={{ width: '100%', height: 400, border: 'none' }} />
                ) : (
                  <img src={previewModal.url} alt="신분증" style={{ maxWidth: '100%', maxHeight: 400 }} />
                )}
              </div>

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button style={btnSmall} onClick={() => handleDownloadDoc(previewModal.settlementId)}>다운로드</button>
                <button style={btnSmall} onClick={() => { setPreviewModal(null); setUploadModal({ settlementId: previewModal.settlementId, participantName: previewModal.participantName, mode: 'replace' }); }}>교체</button>
                <button style={{ ...btnSmall, color: '#C08030' }} onClick={() => { setPreviewModal(null); handleDeleteDoc(previewModal.settlementId); }}>삭제</button>
              </div>
            </div>
          </div>
        )}

        {/* Hidden direct upload input (single file) */}
        <input
          ref={directUploadRef}
          type="file"
          accept=".jpg,.jpeg,.png,.pdf"
          style={{ display: 'none' }}
          onChange={handleDirectFileChange}
        />
      </div>
    </AppShell>
  );
}
