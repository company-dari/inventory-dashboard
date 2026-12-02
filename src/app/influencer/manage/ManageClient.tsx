'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import AppShell from '@/components/AppShell';
import CustomSelect from '@/components/CustomSelect';
import DatePicker from '@/components/DatePicker';
import {
  COLLAB_TYPE_LABELS,
  PARTICIPANT_STATUS_LABELS,
  CAMPAIGN_STATUS_LABELS,
  CHANNEL_LABELS,
  CONTENT_FORMAT_LABELS,
  SETTLEMENT_STAGE_LABELS,
  FINAL_CONTENT_TYPES,
  isPaidCollab,
  getSettlementStatus,
  getSettlementDisplayStatus,
  formatContentFormats,
  type CollabType,
  type CampaignStatus,
  type Channel,
  type ContentFormat,
  type ContentFormatEntry,
  type ProvidedProduct,
  type InfluencerProduct,
  type ProductSet,
  type SettlementStage,
} from '@/lib/types/influencer';
import { formatFileSize, formatKRW } from '@/lib/helpers';
import { isParticipantCompletedSimple, getParticipantProgress, getParticipantStep, getSkipConfig, type ParticipantProgress } from '@/lib/influencer/metrics';
import { daysBetween, formatDDay, getDDayStyle } from '@/lib/dday';
import { colors, typo, spacing, radii, STEP_LABELS } from '@/lib/influencer/styles';
import { Chip, Btn, Card, Drawer, Toast, MoreButton, Menu } from '@/lib/influencer/ui';

/* ── Types ─────────────────────────────────────────────── */

type ParticipantStatus =
  | 'pending'
  | 'product_sent'
  | 'content_submitted'
  | 'published'
  | 'completed'
  | 'cancelled';

type ConsentStatus = 'not_sent' | 'sent' | 'agreed' | 'expired';
type SettlementDocStatus = 'none' | 'docs_requested' | 'docs_submitted' | 'payment_requested' | 'paid';

interface Participant {
  id: string;
  campaign_id: string;
  name: string;
  display_name: string | null;
  channel: Channel | null;
  handle: string | null;
  profile_url: string | null;
  collab_type: CollabType | null;
  product: string | null;
  product_quantity: number;
  product_cost: number;
  provided_products: ProvidedProduct[];
  product_set_name: string | null;
  content_formats: ContentFormatEntry[];
  fee: number;
  rs_ratio: number | null;
  post_type: string | null;
  post_count: number;
  content_deadline: string | null;
  publish_deadline: string | null;
  secondary_use: boolean;
  secondary_use_period: string | null;
  status: ParticipantStatus;
  consent_status: ConsentStatus;
  consent_token: string | null;
  consent_token_expires_at: string | null;
  consent_agreed_at: string | null;
  consent_ip: string | null;
  settlement_status: SettlementDocStatus;
  settlement_token: string | null;
  settlement_token_expires_at: string | null;
  published_url: string | null;
  phone: string | null;
  planned_draft_date: string | null;
  planned_edit_date: string | null;
  planned_upload_date: string | null;
  planned_payment_date: string | null;
  confirmed_draft_date: string | null;
  confirmed_edit_date: string | null;
  confirmed_upload_date: string | null;
  draft_received_at: string | null;
  edit_received_at: string | null;
  uploaded_at: string | null;
  comments: string | null;
  delivery_name: string | null;
  delivery_phone: string | null;
  delivery_address: string | null;
  delivery_postal_code: string | null;
  delivery_address_base: string | null;
  delivery_address_detail: string | null;
  memo: string | null;
  bank_name: string | null;
  bank_holder: string | null;
  business_name: string | null;
  created_at: string;
  _deliverables?: Record<string, { link_url?: string; memo?: string; received_at?: string; file_url?: string; original_filename?: string; mime_type?: string; file_size?: number; content_type?: string }>;
}

interface Campaign {
  id: string;
  name: string;
  month: string | null;
  collab_type: CollabType;
  budget: number;
  target_product: string | null;
  advertised_products: string[];
  manager: string | null;
  status: CampaignStatus;
  memo: string | null;
  created_at: string;
  inf_participants: Participant[];
}

/* ── Component ─────────────────────────────────────────── */

export default function ManageClient() {
  const [createdAtSort, setCreatedAtSort] = useState<'asc' | 'desc'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('manage_sort_dir');
      if (saved === 'desc') return 'desc';
    }
    return 'asc';
  });
  const toggleCreatedAtSort = useCallback(() => {
    setCreatedAtSort(prev => {
      const next = prev === 'asc' ? 'desc' : 'asc';
      localStorage.setItem('manage_sort_dir', next);
      return next;
    });
  }, []);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [segment, setSegment] = useState<'active' | 'completed'>('active');
  const [typeFilter, setTypeFilter] = useState<'all' | 'paid' | 'free'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [completedYear, setCompletedYear] = useState<number | null>(null);

  // Settings data
  const [settingsProducts, setSettingsProducts] = useState<InfluencerProduct[]>([]);
  const [settingsSets, setSettingsSets] = useState<ProductSet[]>([]);

  // Create/Edit campaign modal
  const [showCampaignModal, setShowCampaignModal] = useState(false);
  const [editCampaignId, setEditCampaignId] = useState<string | null>(null);
  const [campaignForm, setCampaignForm] = useState({
    name: '',
    month: '',
    collab_type: 'free_seeding' as CollabType,
    advertised_products: [] as string[],
    budget: 0,
    status: 'active' as CampaignStatus,
    memo: '',
  });

  // Campaign ⋯ menu
  const [campaignMenuId, setCampaignMenuId] = useState<string | null>(null);

  // Participant ⋯ menu
  const [partMenuId, setPartMenuId] = useState<string | null>(null);

  // Memo popover
  const [memoTarget, setMemoTarget] = useState<{ type: 'campaign' | 'participant'; id: string; memo: string } | null>(null);
  const [memoText, setMemoText] = useState('');
  // Expanded campaign memo
  const [expandedMemo, setExpandedMemo] = useState<string | null>(null);
  const [campaignMemoEdit, setCampaignMemoEdit] = useState<string | null>(null);

  // Add/Edit participant modal
  const [showPartModal, setShowPartModal] = useState(false);
  const [editPartId, setEditPartId] = useState<string | null>(null);
  const [partCampaignId, setPartCampaignId] = useState<string | null>(null);
  const [partForm, setPartForm] = useState({
    name: '',
    display_name: '',
    channel: '' as string,
    profile_url: '',
    collab_type: 'free_seeding' as CollabType,
    provided_products: [] as ProvidedProduct[],
    product_set_name: '' as string,
    content_formats: [] as ContentFormatEntry[],
    fee: 0,
    rs_ratio: '' as string,
    secondary_use: false,
    secondary_use_period: '',
    memo: '',
  });

  // Detail modal
  const [detailPart, setDetailPart] = useState<Participant | null>(null);
  const [detailCampaign, setDetailCampaign] = useState<Campaign | null>(null);

  // Upload confirmation modal
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadPartId, setUploadPartId] = useState<string | null>(null);
  const [uploadForm, setUploadForm] = useState({ upload_date: '', content_url: '' });

  // Delete confirmation modal
  const [deleteModal, setDeleteModal] = useState<{
    type: 'campaign' | 'participant';
    id: string;
    name: string;
    participantCount: number;
    consentCount: number;
    settlementCount: number;
    hasSettlement: boolean;
  } | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  // Progress slide panel
  const [progressPanel, setProgressPanel] = useState<{ type: 'consent' | 'upload' | 'payment'; participant: Participant } | null>(null);

  // Error message
  const [errorMsg, setErrorMsg] = useState('');
  // Modal saving states + in-modal errors
  const [campaignSaving, setCampaignSaving] = useState(false);
  const [campaignError, setCampaignError] = useState('');
  const [partSaving, setPartSaving] = useState(false);
  const [partError, setPartError] = useState('');
  const [uploadSaving, setUploadSaving] = useState(false);
  const [uploadError, setUploadError] = useState('');
  // Copy toast
  const [copyToast, setCopyToast] = useState(false);
  // Modal drag-close prevention
  const mouseDownRef = useRef<EventTarget | null>(null);

  // Undo confirmation modal (uncheck a completed step)
  const [undoConfirmModal, setUndoConfirmModal] = useState<{
    participantId: string;
    step: string;
    stepLabel: string;
  } | null>(null);
  const [undoConfirmLoading, setUndoConfirmLoading] = useState(false);
  const [undoConfirmError, setUndoConfirmError] = useState('');

  // Edit step modal (reopen receive modal with existing values)
  const [editStepModal, setEditStepModal] = useState<{
    participantId: string;
    step: string;
    stepLabel: string;
    link: string;
    receivedDate: string;
    memo: string;
    noLink: boolean;
    // File upload fields
    fileUrl: string;
    originalFilename: string;
    mimeType: string;
    fileSize: number;
    // Upload step fields
    contentType: string;
  } | null>(null);
  const [editStepSaving, setEditStepSaving] = useState(false);
  const [editStepError, setEditStepError] = useState('');
  const [editStepUploading, setEditStepUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Reset modal (participant or campaign)
  const [resetModal, setResetModal] = useState<{
    type: 'participant' | 'campaign';
    id: string;
    name: string;
    confirmName: string;
  } | null>(null);
  const [resetConfirmInput, setResetConfirmInput] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState('');

  // Manage toast with undo
  const [manageToast, setManageToast] = useState<{
    message: string;
    undoAction?: () => void;
  } | null>(null);
  const manageToastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Drag-and-drop file upload state

  // Step cell popover (click to open, replaces hover actions)
  const [stepPopoverId, setStepPopoverId] = useState<string | null>(null);
  const stepPopoverRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!stepPopoverId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setStepPopoverId(null); };
    const onMouse = (e: MouseEvent) => {
      if (stepPopoverRef.current && !stepPopoverRef.current.contains(e.target as Node)) setStepPopoverId(null);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouse);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onMouse); };
  }, [stepPopoverId]);

  // Fetch settings on mount
  useEffect(() => {
    fetch('/api/influencer/settings')
      .then((r) => r.json())
      .then((d) => {
        if (d && !d.error) {
          setSettingsProducts(d.influencer_products?.products ?? []);
          setSettingsSets(d.influencer_product_sets?.sets ?? []);
        }
      })
      .catch(() => {});
  }, []);

  const fetchCampaigns = async () => {
    try {
      const res = await fetch('/api/influencer/campaigns');
      if (!res.ok) { console.error('[fetchCampaigns] HTTP', res.status); }
      const data = await res.json();
      setCampaigns(Array.isArray(data) ? data : []);
    } catch (e) {
      console.error('[fetchCampaigns] error:', e);
      setCampaigns([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchCampaigns(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Campaign Handlers ─────────────────────────────────── */

  const openCreateCampaign = () => {
    setEditCampaignId(null);
    setCampaignForm({ name: '', month: '', collab_type: 'free_seeding', advertised_products: [], budget: 0, status: 'active', memo: '' });
    setShowCampaignModal(true);
  };

  const openEditCampaign = (c: Campaign) => {
    setEditCampaignId(c.id);
    setCampaignForm({
      name: c.name,
      month: c.month || '',
      collab_type: (c.collab_type as CollabType) || 'free_seeding',
      advertised_products: c.advertised_products ?? [],
      budget: c.budget,
      status: c.status,
      memo: c.memo || '',
    });
    setShowCampaignModal(true);
    setCampaignMenuId(null);
  };

  const handleSaveCampaign = async () => {
    setCampaignSaving(true);
    setCampaignError('');
    try {
      const res = editCampaignId
        ? await fetch('/api/influencer/campaigns', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: editCampaignId, ...campaignForm }),
          })
        : await fetch('/api/influencer/campaigns', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(campaignForm),
          });

      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setCampaignError(d.error || '저장에 실패했습니다. 다시 시도해주세요.');
        setCampaignSaving(false);
        return;
      }
      setShowCampaignModal(false);
      setCampaignError('');
      fetchCampaigns();
    } catch {
      setCampaignError('네트워크 오류입니다. 다시 시도해주세요.');
    } finally {
      setCampaignSaving(false);
    }
  };

  const openDeleteCampaign = (c: Campaign) => {
    const parts = c.inf_participants ?? [];
    const consentCount = parts.filter((p) => p.consent_status === 'agreed').length;
    const hasSettlementStatus = parts.some((p) =>
      ['docs_submitted', 'payment_requested', 'paid'].includes(p.settlement_status)
    );
    setDeleteModal({
      type: 'campaign',
      id: c.id,
      name: c.name,
      participantCount: parts.length,
      consentCount,
      settlementCount: 0,
      hasSettlement: hasSettlementStatus,
    });
    setDeleteConfirmName('');
    setCampaignMenuId(null);
  };

  const openDeleteParticipant = (p: Participant) => {
    const hasSettlement = ['docs_submitted', 'payment_requested', 'paid'].includes(p.settlement_status);
    setDeleteModal({
      type: 'participant',
      id: p.id,
      name: p.name,
      participantCount: 0,
      consentCount: p.consent_status === 'agreed' ? 1 : 0,
      settlementCount: 0,
      hasSettlement,
    });
    setDeleteConfirmName('');
    setPartMenuId(null);
  };

  const handleDelete = async () => {
    if (!deleteModal) return;
    if (deleteModal.hasSettlement && deleteConfirmName !== deleteModal.name) return;

    setDeleteLoading(true);
    const endpoint = deleteModal.type === 'campaign'
      ? '/api/influencer/campaigns'
      : '/api/influencer/participants';
    const payload: Record<string, unknown> = { id: deleteModal.id };
    if (deleteModal.hasSettlement) payload.confirm_name = deleteConfirmName;

    const res = await fetch(endpoint, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    setDeleteLoading(false);

    if (!res.ok) {
      if (data.code === 'confirm_required') {
        setDeleteModal({ ...deleteModal, hasSettlement: true });
        setErrorMsg(data.error);
        setTimeout(() => setErrorMsg(''), 6000);
        return;
      }
      setErrorMsg(data.error || '삭제 실패');
      setTimeout(() => setErrorMsg(''), 4000);
      return;
    }

    setDeleteModal(null);
    if (detailPart?.id === deleteModal.id) { setDetailPart(null); setDetailCampaign(null); }
    fetchCampaigns();
  };

  const handleArchive = async (type: 'campaign' | 'participant', id: string) => {
    const endpoint = type === 'campaign'
      ? '/api/influencer/campaigns'
      : '/api/influencer/participants';
    const res = await fetch(endpoint, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'archive', id }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setErrorMsg(data.error || '보관 처리 실패');
      setTimeout(() => setErrorMsg(''), 4000);
      return;
    }
    setDeleteModal(null);
    fetchCampaigns();
  };

  /* ── Participant Handlers ────────────────────────────── */

  const openAddParticipant = (campaignId: string) => {
    setEditPartId(null);
    setPartCampaignId(campaignId);
    const camp = campaigns.find((c) => c.id === campaignId);
    setPartForm({
      name: '', display_name: '', channel: '', profile_url: '',
      collab_type: camp?.collab_type || 'free_seeding', provided_products: [], product_set_name: '',
      content_formats: [], fee: 0, rs_ratio: '',
      secondary_use: false, secondary_use_period: '', memo: '',
    });
    setShowPartModal(true);
  };

  const openEditParticipant = (p: Participant) => {
    setEditPartId(p.id);
    setPartCampaignId(p.campaign_id);
    const camp = campaigns.find((c) => c.id === p.campaign_id);
    setPartForm({
      name: p.name,
      display_name: p.display_name || '',
      channel: p.channel || '',
      profile_url: p.profile_url || '',
      collab_type: (p.collab_type as CollabType) || camp?.collab_type || ((p.fee || 0) > 0 ? 'fixed_fee' : 'free_seeding'),
      provided_products: p.provided_products ?? [],
      product_set_name: p.product_set_name || p.product || '',
      content_formats: p.content_formats ?? [],
      fee: p.fee || 0,
      rs_ratio: p.rs_ratio != null ? String(p.rs_ratio) : '',
      secondary_use: p.secondary_use ?? false,
      secondary_use_period: p.secondary_use_period || '',
      memo: p.memo || '',
    });
    setShowPartModal(true);
    setPartMenuId(null);
  };

  const handleSaveParticipant = async () => {
    setPartSaving(true);
    setPartError('');
    try {
      const payload: Record<string, unknown> = {
        name: partForm.name,
        display_name: partForm.display_name || null,
        channel: partForm.channel || null,
        profile_url: partForm.profile_url || null,
        collab_type: partForm.collab_type,
        provided_products: partForm.provided_products,
        product_set_name: partForm.product_set_name || null,
        content_formats: partForm.content_formats,
        fee: isPaidCollab(partForm.collab_type) ? partForm.fee : 0,
        rs_ratio: partForm.collab_type === 'fixed_fee_rs' && partForm.rs_ratio ? parseFloat(partForm.rs_ratio) : null,
        secondary_use: partForm.secondary_use,
        secondary_use_period: partForm.secondary_use_period || null,
        memo: partForm.memo || null,
      };

      let res: Response;
      if (editPartId) {
        payload.id = editPartId;
        res = await fetch('/api/influencer/participants', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } else {
        payload.campaign_id = partCampaignId;
        res = await fetch('/api/influencer/participants', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }

      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setPartError(d.error || '저장에 실패했습니다. 다시 시도해주세요.');
        setPartSaving(false);
        return;
      }
      setShowPartModal(false);
      setPartError('');
      fetchCampaigns();
    } catch {
      setPartError('네트워크 오류입니다. 다시 시도해주세요.');
    } finally {
      setPartSaving(false);
    }
  };

  const handleUpdateParticipant = async (id: string, updates: Record<string, unknown>) => {
    const res = await fetch('/api/influencer/participants', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...updates }),
    });
    const updated = await res.json();
    if (!res.ok) {
      setErrorMsg(updated.error || '업데이트 실패');
      setTimeout(() => setErrorMsg(''), 4000);
      return;
    }
    fetchCampaigns();
    if (detailPart?.id === id && updated && !updated.error) {
      setDetailPart({ ...updated, _deliverables: detailPart._deliverables || {} });
    }
  };

  const getLinkUrl = (token: string, type: 'consent' | 'settlement') => {
    const path = type === 'consent' ? 'consent' : 'settlement';
    return `${window.location.origin}/influencer/${path}/${token}`;
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopyToast(true);
      setTimeout(() => setCopyToast(false), 2000);
    });
  };

  // Show toast with optional undo, auto-dismiss after 5s
  const showManageToast = (message: string, undoAction?: () => void) => {
    if (manageToastTimer.current) clearTimeout(manageToastTimer.current);
    setManageToast({ message, undoAction });
    manageToastTimer.current = setTimeout(() => setManageToast(null), 5000);
  };

  // Handle undo step confirmation
  const handleUndoStepConfirm = async () => {
    if (!undoConfirmModal) return;
    setUndoConfirmLoading(true);
    setUndoConfirmError('');
    try {
      const res = await fetch('/api/influencer/participants/check-step', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participant_id: undoConfirmModal.participantId,
          step: undoConfirmModal.step,
          undo: true,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: '알 수 없는 오류' }));
        setUndoConfirmError(err.error || '취소에 실패했습니다');
        return;
      }
      fetchCampaigns();
      if (detailPart?.id === undoConfirmModal.participantId) {
        const stepColMap: Record<string, string> = { draft: 'draft_received_at', edit: 'edit_received_at', upload: 'uploaded_at' };
        const key = stepColMap[undoConfirmModal.step] || 'draft_received_at';
        const updated = { ...detailPart, [key]: null };
        if (undoConfirmModal.step === 'upload') {
          updated.published_url = null;
          updated.status = 'content_submitted';
        }
        const newDlv = { ...(detailPart._deliverables || {}) };
        delete newDlv[undoConfirmModal.step];
        updated._deliverables = newDlv;
        setDetailPart(updated);
      }
      setUndoConfirmModal(null);
      showManageToast(`${undoConfirmModal.stepLabel} 수령 기록이 취소되었습니다`);
    } finally {
      setUndoConfirmLoading(false);
    }
  };

  // Handle file upload for edit step
  const handleEditStepFileUpload = async (file: File) => {
    if (!editStepModal) return;
    setEditStepUploading(true);
    setEditStepError('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/influencer/files/upload', { method: 'POST', body: formData });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: '업로드 실패' }));
        setEditStepError(err.error || '파일 업로드에 실패했습니다');
        return;
      }
      const data = await res.json();
      setEditStepModal({
        ...editStepModal,
        fileUrl: data.url,
        originalFilename: data.original_filename,
        mimeType: data.mime_type,
        fileSize: data.file_size,
        noLink: true,
      });
    } finally {
      setEditStepUploading(false);
    }
  };

  // Handle edit step save
  const handleEditStepSave = async () => {
    if (!editStepModal) return;
    const isFileStep = editStepModal.step === 'edit' && editStepModal.fileUrl;
    const isUploadStep = editStepModal.step === 'upload';
    if (!isFileStep && !editStepModal.noLink && !editStepModal.link.trim()) {
      setEditStepError(isUploadStep ? '콘텐츠 URL을 입력하세요' : '링크를 입력하세요');
      return;
    }
    if (isUploadStep && !editStepModal.contentType) {
      setEditStepError('콘텐츠 유형을 선택하세요');
      return;
    }
    setEditStepSaving(true);
    setEditStepError('');
    try {
      const payload: Record<string, unknown> = {
        participant_id: editStepModal.participantId,
        step: editStepModal.step,
        link: editStepModal.noLink && !isFileStep ? '' : editStepModal.link.trim(),
        memo: editStepModal.memo.trim(),
        received_at: editStepModal.receivedDate ? new Date(editStepModal.receivedDate + 'T00:00:00+09:00').toISOString() : undefined,
        status: 'approved',
      };
      // File fields
      if (editStepModal.fileUrl) {
        payload.file_url = editStepModal.fileUrl;
        payload.original_filename = editStepModal.originalFilename;
        payload.mime_type = editStepModal.mimeType;
        payload.file_size = editStepModal.fileSize;
      }
      // Content type for upload step
      if (editStepModal.contentType) {
        payload.content_type = editStepModal.contentType;
      }
      const res = await fetch('/api/influencer/participants/check-step', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: '알 수 없는 오류' }));
        setEditStepError(err.error || '저장에 실패했습니다');
        return;
      }
      const result = await res.json();
      fetchCampaigns();
      if (detailPart?.id === editStepModal.participantId) {
        const stepColMap: Record<string, string> = { draft: 'draft_received_at', edit: 'edit_received_at', upload: 'uploaded_at' };
        const key = stepColMap[editStepModal.step];
        const updated = { ...detailPart };
        (updated as Record<string, unknown>)[key] = result.value;
        if (editStepModal.step === 'upload' && editStepModal.link) {
          updated.published_url = editStepModal.link.trim();
          updated.status = 'published';
        }
        const newDlv = { ...(detailPart._deliverables || {}) };
        if (result.deliverable) {
          newDlv[editStepModal.step] = result.deliverable;
        }
        updated._deliverables = newDlv;
        setDetailPart(updated);
      }
      setEditStepModal(null);
      showManageToast(
        `${editStepModal.stepLabel} ${editStepModal.step === 'upload' ? '확인' : '컨펌'} 완료`,
        () => {
          fetch('/api/influencer/participants/check-step', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              participant_id: editStepModal.participantId,
              step: editStepModal.step,
              undo: true,
            }),
          }).then(() => {
            fetchCampaigns();
            setManageToast(null);
          });
        },
      );
    } finally {
      setEditStepSaving(false);
    }
  };

  // Handle reset
  const handleResetConfirm = async () => {
    if (!resetModal) return;
    if (resetConfirmInput !== resetModal.confirmName) return;
    setResetLoading(true);
    setResetError('');
    try {
      const res = await fetch('/api/influencer/participants/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          resetModal.type === 'participant'
            ? { type: 'participant', participant_id: resetModal.id }
            : { type: 'campaign', campaign_id: resetModal.id },
        ),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: '알 수 없는 오류' }));
        setResetError(err.error || '초기화에 실패했습니다');
        return;
      }
      fetchCampaigns();
      if (detailPart && resetModal.type === 'participant' && detailPart.id === resetModal.id) {
        setDetailPart({
          ...detailPart,
          draft_received_at: null,
          edit_received_at: null,
          uploaded_at: null,
          published_url: null,
          _deliverables: {},
        });
      }
      if (resetModal.type === 'campaign' && detailPart) {
        // Refresh detail if the current participant belongs to this campaign
        setDetailPart(null);
      }
      setResetModal(null);
      setResetConfirmInput('');
      showManageToast('진행 기록이 초기화되었습니다');
    } finally {
      setResetLoading(false);
    }
  };

  const openUploadModal = (p: Participant) => {
    setUploadPartId(p.id);
    setUploadForm({
      upload_date: p.planned_upload_date || new Date().toISOString().slice(0, 10),
      content_url: p.published_url || '',
    });
    setShowUploadModal(true);
    setPartMenuId(null);
  };

  const handleUploadConfirm = async () => {
    if (!uploadPartId || !uploadForm.content_url) return;
    setUploadSaving(true);
    setUploadError('');
    try {
      // Use check-step API so uploaded_at + deliverable are properly set
      const receivedDate = uploadForm.upload_date || new Date().toISOString().slice(0, 10);
      const res = await fetch('/api/influencer/participants/check-step', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participant_id: uploadPartId,
          step: 'upload',
          link: uploadForm.content_url.trim(),
          received_at: new Date(receivedDate + 'T00:00:00+09:00').toISOString(),
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUploadError(result.error || '저장에 실패했습니다. 다시 시도해주세요.');
        setUploadSaving(false);
        return;
      }
      if (detailPart?.id === uploadPartId) {
        const updated = { ...detailPart };
        updated.uploaded_at = result.value;
        updated.published_url = uploadForm.content_url.trim();
        updated.status = 'published';
        const newDlv = { ...(detailPart._deliverables || {}) };
        if (result.deliverable) newDlv.upload = result.deliverable;
        updated._deliverables = newDlv;
        setDetailPart(updated);
      }
      setShowUploadModal(false);
      setUploadPartId(null);
      setUploadForm({ upload_date: '', content_url: '' });
      setUploadError('');
      fetchCampaigns();
    } catch {
      setUploadError('네트워크 오류입니다. 다시 시도해주세요.');
    } finally {
      setUploadSaving(false);
    }
  };

  /* ── Product Set helpers ──────────────────────────────── */

  const toggleContentFormat = (format: ContentFormat) => {
    const existing = partForm.content_formats.find((f) => f.format === format);
    if (existing) {
      setPartForm({ ...partForm, content_formats: partForm.content_formats.filter((f) => f.format !== format) });
    } else {
      setPartForm({ ...partForm, content_formats: [...partForm.content_formats, { format, count: 1 }] });
    }
  };

  const toggleProductSet = (name: string) => {
    const current = partForm.product_set_name ? partForm.product_set_name.split(',') : [];
    const next = current.includes(name) ? current.filter((n) => n !== name) : [...current, name];
    setPartForm({ ...partForm, product_set_name: next.join(',') });
  };

  /* ── Helpers ──────────────────────────────────────────── */

  const fmtKRW = (n: number) => n > 0 ? formatKRW(n) : '-';

  // 상태 표시: 점 + 텍스트 (칩 대체)
  const dotWrap: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 7 };
  const dot = (c: string): React.CSSProperties => ({ width: 7, height: 7, borderRadius: '50%', background: c, flex: 'none' });
  const dotTxt: React.CSSProperties = { fontSize: 12, fontWeight: 400, color: colors.textPrimary, whiteSpace: 'nowrap' };
  const DOT = { green: '#86C9A8', blue: '#8FAEE0', teal: '#7FC4CE', orange: '#F0B86E', gray: '#CDD2D8' };
  const dateLink: React.CSSProperties = { color: colors.textPrimary, textDecoration: 'none', fontSize: 12, borderBottom: '1px solid #C9CED4', paddingBottom: 1 };

  /* ── Memo helpers ─────────────────────────────────────── */

  const MemoIcon = ({ hasMemo, size = 12 }: { hasMemo: boolean; size?: number }) => (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" style={{ flexShrink: 0 }}>
      <path d="M3 2.5h10c.83 0 1.5.67 1.5 1.5v7c0 .83-.67 1.5-1.5 1.5H6l-3 2.5V4c0-.83.67-1.5 1.5-1.5Z" stroke={hasMemo ? '#9AA2AA' : '#C4CAD1'} strokeWidth="1.2" fill="none" />
      {hasMemo && <circle cx="8" cy="7.5" r="1" fill="#9AA2AA" />}
    </svg>
  );

  const openMemoPopover = (type: 'campaign' | 'participant', id: string, memo: string | null) => {
    setMemoTarget({ type, id, memo: memo || '' });
    setMemoText(memo || '');
  };

  const saveMemo = async () => {
    if (!memoTarget) return;
    const endpoint = memoTarget.type === 'campaign' ? '/api/influencer/campaigns' : '/api/influencer/participants';
    await fetch(endpoint, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: memoTarget.id, memo: memoText || null }),
    });
    setMemoTarget(null);
    fetchCampaigns();
  };


  /* ── Styles (design tokens) ──────────────────────────── */

  const sectionStyle: React.CSSProperties = {
    background: colors.surface, border: `1px solid ${colors.border}`,
    borderRadius: radii.card, marginBottom: spacing.gap, overflow: 'hidden',
  };
  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '8px 12px', border: `1px solid ${colors.border}`,
    borderRadius: radii.button, fontSize: 14, fontFamily: 'var(--font)',
    background: colors.surface, color: colors.textPrimary, boxSizing: 'border-box' as const,
  };
  const labelStyle: React.CSSProperties = {
    fontSize: 13, fontWeight: 500, color: colors.textSecondary, marginBottom: 4, display: 'block',
  };
  const hintStyle: React.CSSProperties = { fontSize: 11, color: colors.textMuted, marginTop: 2 };

  const campaignStatusBadge = (status: CampaignStatus) => (
    <Chip variant="gray">{CAMPAIGN_STATUS_LABELS[status]}</Chip>
  );

  const modalOverlay: React.CSSProperties = {
    position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.3)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200,
  };
  const modalContent: React.CSSProperties = {
    background: colors.surface, borderRadius: radii.card, padding: spacing.cardPadding,
    width: 520, maxHeight: '85vh', overflowY: 'auto',
  };
  const btnPrimary: React.CSSProperties = {
    padding: '8px 20px', background: '#1F2328', color: '#fff',
    border: 'none', borderRadius: 7, fontSize: 13, fontWeight: 500,
    height: 36, cursor: 'pointer', fontFamily: 'var(--font)',
  };
  const btnGhost: React.CSSProperties = {
    padding: '5px 10px', background: 'none', border: `1px solid ${colors.border}`,
    borderRadius: 7, fontSize: 12.5, fontWeight: 500, cursor: 'pointer', color: colors.textSecondary,
    fontFamily: 'var(--font)',
  };
  const btnSmall: React.CSSProperties = {
    padding: '3px 10px', background: 'none', border: `1px solid ${colors.border}`,
    borderRadius: 7, fontSize: 12, cursor: 'pointer', color: colors.textSecondary,
    whiteSpace: 'nowrap', fontFamily: 'var(--font)',
  };
  const toggleChipStyle = (active: boolean): React.CSSProperties => ({
    padding: '4px 12px', borderRadius: 16, fontSize: 13,
    border: active ? `1px solid ${colors.textPrimary}` : `1px solid ${colors.border}`,
    background: active ? colors.textPrimary : 'transparent',
    color: active ? '#fff' : colors.textSecondary, cursor: 'pointer',
  });

  /* ── Derived data ──────────────────────────────────────── */

  const displayName = useCallback((name: string) => name.replace(/\s*캠페인(?=\s*[\(（]|\s*$)/, '').trim(), []);

  const getNearestDeadline = useCallback((campaign: Campaign): { date: string; days: number } | null => {
    const skip = getSkipConfig(campaign);
    let nearest: { date: string; days: number } | null = null;
    for (const p of campaign.inf_participants) {
      if (isParticipantCompletedSimple(p)) continue;
      const step = getParticipantStep(p as unknown as Record<string, unknown>, skip);
      let dl: string | null = null;
      if (step === 'consent') dl = null; // consent has no deadline
      else if (step === 'draft') dl = p.planned_draft_date;
      else if (step === 'edit') dl = p.planned_edit_date;
      else if (step === 'upload') dl = p.planned_upload_date || p.content_deadline;
      else if (step === 'payment') dl = p.planned_payment_date;
      if (!dl) continue;
      const d = daysBetween(null, dl);
      if (!nearest || d < nearest.days) nearest = { date: dl, days: d };
    }
    return nearest;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const activeCampaigns = useMemo(() => campaigns.filter(c => c.status !== 'completed'), [campaigns]);
  const completedCampaigns = useMemo(() => campaigns.filter(c => c.status === 'completed'), [campaigns]);

  const filterByType = useCallback((list: Campaign[]) => {
    if (typeFilter === 'all') return list;
    return list.filter(c => typeFilter === 'paid' ? isPaidCollab(c.collab_type) : !isPaidCollab(c.collab_type));
  }, [typeFilter]);

  const filterBySearch = useCallback((list: Campaign[]) => {
    if (!searchQuery.trim()) return list;
    const q = searchQuery.trim().toLowerCase();
    return list.filter(c => c.name.toLowerCase().includes(q) ||
      c.inf_participants.some(p => (p.display_name || p.name).toLowerCase().includes(q)));
  }, [searchQuery]);

  const activeList = useMemo(() => {
    const filtered = filterBySearch(filterByType(activeCampaigns));
    return [...filtered].sort((a, b) => {
      const da = getNearestDeadline(a);
      const db = getNearestDeadline(b);
      if (!da && !db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return da.days - db.days;
    });
  }, [activeCampaigns, filterByType, filterBySearch, getNearestDeadline]);

  const completedYears = useMemo(() => {
    const years = new Set(completedCampaigns.map(c => new Date(c.created_at).getFullYear()));
    return Array.from(years).sort((a, b) => b - a);
  }, [completedCampaigns]);

  useEffect(() => {
    if (completedYears.length > 0 && completedYear === null) setCompletedYear(completedYears[0]);
  }, [completedYears, completedYear]);

  const completedList = useMemo(() => {
    let filtered = filterBySearch(filterByType(completedCampaigns));
    if (completedYear !== null) filtered = filtered.filter(c => new Date(c.created_at).getFullYear() === completedYear);
    return [...filtered].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [completedCampaigns, completedYear, filterByType, filterBySearch]);

  const completedMonthGroups = useMemo(() => {
    const groups = new Map<string, Campaign[]>();
    for (const c of completedList) {
      const d = new Date(c.created_at);
      const key = `${d.getMonth() + 1}월`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(c);
    }
    return Array.from(groups.entries());
  }, [completedList]);

  const leftList = segment === 'active' ? activeList : completedList;
  const selectedCampaign = useMemo(() => campaigns.find(c => c.id === selectedId) ?? null, [campaigns, selectedId]);

  // Auto-select first when list changes or selection becomes invalid
  useEffect(() => {
    if (leftList.length > 0 && (!selectedId || !leftList.find(c => c.id === selectedId))) {
      setSelectedId(leftList[0].id);
    }
  }, [leftList, selectedId]);

  // URL sync: read on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const cid = params.get('campaign');
    if (cid) setSelectedId(cid);
  }, []);

  // URL sync: write on change
  useEffect(() => {
    if (selectedId) {
      const url = new URL(window.location.href);
      url.searchParams.set('campaign', selectedId);
      window.history.replaceState({}, '', url.toString());
    }
  }, [selectedId]);

  // Step cell helpers
  const fmtDate = (iso: string) => { const d = new Date(iso); return `${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`; };
  const fmtRegDate = (iso: string | null | undefined) => {
    if (!iso) return '—';
    const d = new Date(iso);
    const now = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    if (d.getFullYear() === now.getFullYear()) return `${mm}/${dd}`;
    const yy = String(d.getFullYear()).slice(2);
    return `${yy}/${mm}/${dd}`;
  };
  const stepDlvKey: Record<string, string> = { proposal: 'draft', roughCut: 'edit', upload: 'upload' };
  const stepCellLabels: Record<string, string> = { proposal: '기획안', roughCut: '가편집본', upload: '업로드' };

  /* ── Render ──────────────────────────────────────────── */
  return (
    <AppShell showFilter={false}>
      <div style={{ background: '#F3F5F8', margin: '-20px -24px', padding: '20px 24px', minHeight: '100vh' }}>
        {errorMsg && (
          <div style={{ background: '#FEE2E2', color: '#DC2626', padding: '8px 16px', borderRadius: 8, marginBottom: 12, fontSize: 13 }}>{errorMsg}</div>
        )}

        {/* Hover action CSS */}
        <style>{`.uc:hover .ua{display:flex!important}`}</style>

        {/* 2-column split layout */}
        <div style={{ display: 'grid', gridTemplateColumns: '280px minmax(0, 1fr)', gap: 12, minHeight: 'calc(100vh - 120px)' }}>

          {/* ── Left panel ──────────────────────────── */}
          <div style={{ background: '#FFFFFF', border: '1px solid #CBD1D8', borderRadius: 12, padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <h1 style={{ fontSize: 20, fontWeight: 600 }}>캠페인 관리</h1>
              <button style={btnGhost} onClick={() => { setEditCampaignId(null); setCampaignForm({ name: '', month: '', collab_type: 'free_seeding', advertised_products: [], budget: 0, status: 'active', memo: '' }); setShowCampaignModal(true); }}>
                + 캠페인
              </button>
            </div>

            {/* Search */}
            <input
              style={{ ...inputStyle, height: 32, fontSize: 12, fontWeight: 400, padding: '8px 10px', marginBottom: 8 }}
              placeholder="캠페인 검색"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />

            {/* Segment control */}
            <div style={{ display: 'flex', background: colors.track, borderRadius: 8, padding: 2, marginBottom: 8 }}>
              {(['active', 'completed'] as const).map(s => (
                <button
                  key={s}
                  onClick={() => setSegment(s)}
                  style={{
                    flex: 1, padding: '6px 0', border: 'none', borderRadius: 6, fontSize: 12, fontWeight: segment === s ? 600 : 500,
                    background: segment === s ? '#FFFFFF' : 'transparent',
                    color: segment === s ? colors.textPrimary : '#7C848D',
                    cursor: 'pointer', fontFamily: 'var(--font)',
                    boxShadow: segment === s ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  }}
                >
                  {s === 'active' ? '진행 중' : '완료'}
                </button>
              ))}
            </div>

            {/* Type filter chips */}
            <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
              {(['all', 'paid', 'free'] as const).map(t => (
                <button
                  key={t}
                  onClick={() => setTypeFilter(t)}
                  style={{
                    padding: '5px 10px', borderRadius: 12, fontSize: 12, fontWeight: typeFilter === t ? 600 : 400, fontFamily: 'var(--font)',
                    border: `1px solid ${typeFilter === t ? colors.textSecondary : colors.border}`,
                    background: typeFilter === t ? colors.textPrimary : 'transparent',
                    color: typeFilter === t ? '#fff' : colors.textSecondary, cursor: 'pointer',
                  }}
                >
                  {t === 'all' ? '전체' : t === 'paid' ? '유가' : '무가'}
                </button>
              ))}
            </div>

            {/* Year selector (completed segment only) */}
            {segment === 'completed' && completedYears.length > 0 && (
              <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
                {completedYears.map(y => (
                  <button key={y} onClick={() => setCompletedYear(y)} style={{
                    padding: '5px 10px', borderRadius: 12, fontSize: 12, fontWeight: completedYear === y ? 600 : 400, fontFamily: 'var(--font)',
                    border: `1px solid ${completedYear === y ? colors.textSecondary : colors.border}`,
                    background: completedYear === y ? colors.textPrimary : 'transparent',
                    color: completedYear === y ? '#fff' : colors.textSecondary, cursor: 'pointer',
                  }}>
                    {y}년
                  </button>
                ))}
              </div>
            )}

            {/* Campaign list */}
            <div style={{ maxHeight: 'calc(100vh - 320px)', overflowY: 'auto' }}>
              {loading && <p style={{ padding: '20px 0', fontSize: 13, color: '#7C848D' }}>로딩 중...</p>}

              {/* Active segment: flat list */}
              {segment === 'active' && activeList.map(c => {
                const dl = getNearestDeadline(c);
                const cpaid = isPaidCollab(c.collab_type);
                const isSelected = selectedId === c.id;
                return (
                  <div
                    key={c.id}
                    onClick={() => setSelectedId(c.id)}
                    style={{
                      height: 56, display: 'flex', flexDirection: 'column', justifyContent: 'center',
                      padding: '0 8px', cursor: 'pointer', borderRadius: 8,
                      background: isSelected ? colors.accentLight : 'transparent',
                      borderBottom: '1px solid #E3E7EB',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: cpaid ? '#8FAEE0' : '#CDD2D8', flexShrink: 0, ...(cpaid ? {} : { border: '1px solid rgba(0,0,0,0.08)' }) }} />
                      <span style={{ fontSize: 13, fontWeight: isSelected ? 600 : 500, color: colors.textPrimary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {displayName(c.name)}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, paddingLeft: 14 }}>
                      <span style={{ fontSize: 12, fontWeight: 400, color: '#7C848D' }}>{c.inf_participants.length}명</span>
                      {dl ? (
                        <span style={{ fontSize: 12, fontWeight: dl.days <= 0 ? 500 : 500, color: dl.days <= 0 ? '#C08030' : '#7C848D' }}>
                          {dl.days <= 0 ? '지연' : formatDDay(dl.days)}
                        </span>
                      ) : (
                        <span style={{ fontSize: 12, fontWeight: 500, color: '#7C848D' }}>미정</span>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Completed segment: month groups */}
              {segment === 'completed' && completedMonthGroups.map(([month, list]) => (
                <div key={month}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: '#7C848D', padding: '8px 0 4px' }}>{month}</div>
                  {list.map(c => {
                    const cpaid = isPaidCollab(c.collab_type);
                    const isSelected = selectedId === c.id;
                    return (
                      <div
                        key={c.id}
                        onClick={() => setSelectedId(c.id)}
                        style={{
                          height: 56, display: 'flex', flexDirection: 'column', justifyContent: 'center',
                          padding: '0 8px', cursor: 'pointer', borderRadius: 8,
                          background: isSelected ? colors.accentLight : 'transparent',
                          borderBottom: '1px solid #E3E7EB',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: cpaid ? '#8FAEE0' : '#CDD2D8', flexShrink: 0, ...(cpaid ? {} : { border: '1px solid rgba(0,0,0,0.08)' }) }} />
                          <span style={{ fontSize: 13, fontWeight: isSelected ? 600 : 500, color: colors.textPrimary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {displayName(c.name)}
                          </span>
                        </div>
                        <div style={{ paddingLeft: 14, marginTop: 4 }}>
                          <span style={{ fontSize: 12, fontWeight: 400, color: '#7C848D' }}>{c.inf_participants.length}명</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}

              {/* Empty state */}
              {!loading && leftList.length === 0 && (
                <div style={{ padding: '40px 0', textAlign: 'center' }}>
                  <p style={{ fontSize: 13, color: colors.textMuted }}>
                    {searchQuery ? '검색 결과가 없습니다' : segment === 'active' ? '진행 중인 캠페인이 없습니다' : '완료된 캠페인이 없습니다'}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* ── Right panel ─────────────────────────── */}
          <div style={{ background: '#FFFFFF', border: '1px solid #CBD1D8', borderRadius: 12, padding: '14px 16px', minWidth: 0, minHeight: 'calc(100vh - 160px)' }}>
            {selectedCampaign ? (() => {
              const sc = selectedCampaign;
              const paid = isPaidCollab(sc.collab_type);
              const skip = getSkipConfig(sc);
              const parts = sc.inf_participants ?? [];

              const budget = sc.budget || 0;
              const allocated = parts.reduce((s, p) => s + (Number(p.fee) || 0), 0);
              const burnPct = budget > 0 ? Math.round(allocated / budget * 100) : 0;

              const progressMap = new Map<string, ParticipantProgress>();
              for (const p of parts) {
                progressMap.set(p.id, getParticipantProgress(p as unknown as Record<string, unknown>, p._deliverables || {}, skip));
              }

              const sorted = [...parts].sort((a, b) => {
                if (createdAtSort) {
                  const da = a.created_at ? new Date(a.created_at).getTime() : 0;
                  const db = b.created_at ? new Date(b.created_at).getTime() : 0;
                  const diff = createdAtSort === 'asc' ? da - db : db - da;
                  if (diff !== 0) return diff;
                }
                const pa = progressMap.get(a.id)!;
                const pb = progressMap.get(b.id)!;
                return (pa.currentStage === 'complete' ? 1 : 0) - (pb.currentStage === 'complete' ? 1 : 0);
              });

              const completedCount = parts.filter(p => isParticipantCompletedSimple(p)).length;
              const monthLabel = sc.month || '';
              const typeLabel = paid ? '유가' : '무가';
              const metaItems = [monthLabel, typeLabel, `참여자 ${parts.length}명`].filter(Boolean);
              if (!paid && completedCount > 0) metaItems.push(`${completedCount}명 완료`);

              const fmtNum = (n: number) => new Intl.NumberFormat('ko-KR').format(n);

              // Consent cell
              const renderConsentCell = (p: Participant) => {
                const cs = p.consent_status;
                const dc = cs === 'agreed' ? '#86C9A8' : cs === 'sent' ? '#8FAEE0' : cs === 'expired' ? '#F0B86E' : '#CDD2D8';
                const isLightDot = cs === 'not_sent';
                const label = cs === 'agreed' ? '동의 완료' : cs === 'sent' ? '발송 완료' : cs === 'expired' ? '만료' : '미발송';
                const dateStr = cs === 'agreed' && p.consent_agreed_at ? fmtDate(p.consent_agreed_at) : null;
                return (
                  <div className="uc" style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: dc, flexShrink: 0, ...(isLightDot ? { border: '1px solid rgba(0,0,0,0.08)' } : {}) }} />
                    <span style={{ fontSize: 13, fontWeight: 500, color: colors.textPrimary, whiteSpace: 'nowrap' }}>{dateStr || label}</span>
                    <div className="ua" style={{ display: 'none', position: 'absolute', top: -2, right: 0, gap: 3, zIndex: 5 }}>
                      {p.consent_token ? (
                        <>
                          <button style={{ padding: '2px 6px', fontSize: 10, borderRadius: 4, border: 'none', background: '#1A1D21', color: '#fff', cursor: 'pointer' }}
                            onClick={(e) => { e.stopPropagation(); copyToClipboard(getLinkUrl(p.consent_token!, 'consent')); }}>복사</button>
                          <button style={{ padding: '2px 6px', fontSize: 10, borderRadius: 4, border: '1px solid #CBD1D8', background: '#fff', cursor: 'pointer' }}
                            onClick={(e) => { e.stopPropagation(); window.open(getLinkUrl(p.consent_token!, 'consent'), '_blank'); }}>열기</button>
                        </>
                      ) : cs !== 'agreed' ? (
                        <button style={{ padding: '2px 6px', fontSize: 10, borderRadius: 4, border: 'none', background: '#1A1D21', color: '#fff', cursor: 'pointer' }}
                          onClick={(e) => { e.stopPropagation(); handleUpdateParticipant(p.id, { generate_consent_token: true }); }}>발송</button>
                      ) : null}
                    </div>
                  </div>
                );
              };

              // Step cell (paid table)
              // Step cell — click opens popover (no hover actions)
              const popoverItemStyle: React.CSSProperties = { display: 'block', width: '100%', padding: '6px 14px', border: 'none', background: 'none', fontSize: 12, fontWeight: 500, color: colors.textPrimary, textAlign: 'left', cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'var(--font)' };
              const renderStepCell = (p: Participant, stepKey: 'proposal' | 'roughCut' | 'upload', progress: ParticipantProgress, isSkipped: boolean) => {
                if (isSkipped) return <span style={{ fontSize: 13, fontWeight: 400, color: '#C4CAD1' }}>—</span>;
                const info = progress[stepKey];
                const isCurrentStage = progress.currentStage === stepKey;
                const dlvKey = stepDlvKey[stepKey];
                const dlv = (p._deliverables || {})[dlvKey];
                const cellId = `${p.id}_${stepKey}`;
                const isOpen = stepPopoverId === cellId;

                const openRegister = (e: React.MouseEvent) => {
                  e.stopPropagation();
                  const kst = new Date(Date.now() + 9 * 3600000);
                  setEditStepModal({
                    participantId: p.id, step: dlvKey, stepLabel: stepCellLabels[stepKey],
                    link: '', receivedDate: kst.toISOString().slice(0, 10), memo: '', noLink: false,
                    fileUrl: '', originalFilename: '', mimeType: '', fileSize: 0, contentType: '',
                  });
                  setEditStepError('');
                  setStepPopoverId(null);
                };

                if (info.done) {
                  const dateStr = info.date ? fmtDate(info.date) : '';
                  const linkUrl = info.url;
                  return (
                    <div style={{ position: 'relative', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                      onClick={(e) => { e.stopPropagation(); setStepPopoverId(isOpen ? null : cellId); }}>
                      <span style={{ fontSize: 13, fontWeight: 500, color: colors.textPrimary, borderBottom: '1px solid #C9CED4', paddingBottom: 1 }}>{dateStr}</span>
                      {isOpen && (
                        <div ref={stepPopoverRef} style={{ position: 'absolute', top: 'calc(50% + 16px)', left: '50%', transform: 'translateX(-50%)', background: '#FFFFFF', border: '1px solid #CBD1D8', borderRadius: 8, padding: '4px 0', zIndex: 50, boxShadow: '0 2px 8px rgba(0,0,0,0.12)', minWidth: 100 }} onClick={e => e.stopPropagation()}>
                          {linkUrl && (
                            <button style={popoverItemStyle}
                              onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = '#F3F5F8'; }}
                              onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ''; }}
                              onClick={(e) => { e.stopPropagation(); window.open(linkUrl, '_blank'); setStepPopoverId(null); }}>열기</button>
                          )}
                          <button style={popoverItemStyle}
                            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = '#F3F5F8'; }}
                            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ''; }}
                            onClick={(e) => {
                              e.stopPropagation();
                              const kst = new Date(Date.now() + 9 * 3600000);
                              setEditStepModal({
                                participantId: p.id, step: dlvKey, stepLabel: stepCellLabels[stepKey],
                                link: (dlv?.link_url as string) || '', receivedDate: info.date?.slice(0, 10) || kst.toISOString().slice(0, 10),
                                memo: (dlv?.memo as string) || '', noLink: false,
                                fileUrl: (dlv?.file_url as string) || '', originalFilename: (dlv?.original_filename as string) || '',
                                mimeType: (dlv?.mime_type as string) || '', fileSize: (dlv?.file_size as number) || 0,
                                contentType: (dlv?.content_type as string) || '',
                              });
                              setEditStepError('');
                              setStepPopoverId(null);
                            }}>수정</button>
                          <button style={{ ...popoverItemStyle, color: '#C0574A' }}
                            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = '#FBEEEC'; }}
                            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ''; }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setStepPopoverId(null);
                              setUndoConfirmModal({ participantId: p.id, step: dlvKey, stepLabel: stepCellLabels[stepKey] });
                              setUndoConfirmError('');
                            }}>삭제</button>
                        </div>
                      )}
                    </div>
                  );
                }

                // Not done — click to register (대기 or —)
                return (
                  <div style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }} onClick={openRegister}>
                    {isCurrentStage ? (
                      <>
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#CDD2D8', flexShrink: 0, border: '1px solid rgba(0,0,0,0.08)' }} />
                        <span style={{ fontSize: 13, fontWeight: 500, color: colors.textPrimary }}>대기</span>
                      </>
                    ) : (
                      <span style={{ fontSize: 13, fontWeight: 400, color: '#C4CAD1' }}>—</span>
                    )}
                  </div>
                );
              };

              // Settlement cell (paid only)
              const renderSettlementCell = (p: Participant, progress: ParticipantProgress) => {
                const ss = p.settlement_status;
                const sd = getSettlementDisplayStatus(ss, !!p.published_url);
                if (sd.label === '—') return <span style={{ fontSize: 13, fontWeight: 400, color: '#C4CAD1' }}>—</span>;

                const isSettlementCurrent = progress.currentStage === 'settlement';
                const sDotMap: Record<string, string> = {
                  paid: '#86C9A8', payment_waiting: '#8FAEE0', payment_requested: '#8FAEE0',
                  docs_submitted: '#7FC4CE', docs_requested: '#F0B86E', expired: '#F0B86E',
                };
                const dotc = sDotMap[ss || ''] || '#CDD2D8';
                const isLightDot = !sDotMap[ss || ''];
                return (
                  <div className="uc" style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: dotc, flexShrink: 0, ...(isLightDot ? { border: '1px solid rgba(0,0,0,0.08)' } : {}) }} />
                    <span style={{ fontSize: 13, fontWeight: 500, color: colors.textPrimary, whiteSpace: 'nowrap' }}>{sd.label}</span>
                    <div className="ua" style={{ display: 'none', position: 'absolute', top: -2, right: 0, gap: 3, zIndex: 5 }}>
                      {p.settlement_token ? (
                        <>
                          <button style={{ padding: '2px 6px', fontSize: 10, borderRadius: 4, border: 'none', background: '#1A1D21', color: '#fff', cursor: 'pointer' }}
                            onClick={(e) => { e.stopPropagation(); copyToClipboard(getLinkUrl(p.settlement_token!, 'settlement')); }}>복사</button>
                          <button style={{ padding: '2px 6px', fontSize: 10, borderRadius: 4, border: '1px solid #CBD1D8', background: '#fff', cursor: 'pointer' }}
                            onClick={(e) => { e.stopPropagation(); window.open(getLinkUrl(p.settlement_token!, 'settlement'), '_blank'); }}>열기</button>
                        </>
                      ) : isSettlementCurrent && p.published_url && ss !== 'paid' && ss !== 'docs_submitted' && ss !== 'payment_requested' ? (
                        <button style={{ padding: '2px 6px', fontSize: 10, borderRadius: 4, border: 'none', background: '#1A1D21', color: '#fff', cursor: 'pointer' }}
                          onClick={(e) => { e.stopPropagation(); handleUpdateParticipant(p.id, { generate_settlement_token: true }); }}>발급</button>
                      ) : null}
                    </div>
                  </div>
                );
              };

              const gridCols = paid
                ? 'minmax(0,0.7fr) minmax(0,1.4fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) 28px'
                : 'minmax(0,0.7fr) minmax(0,1.5fr) minmax(0,1.2fr) minmax(0,1.2fr) minmax(0,1fr) 28px';
              const headers = paid
                ? ['등록일', '인플루언서', '동의서', '기획안', '가편집본', '업로드', '정산']
                : ['등록일', '인플루언서', '동의서', '업로드', '업로드일'];

              return (
                <div style={{ maxWidth: 1100 }}>
                  {/* Header row 1 */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: paid ? '#8FAEE0' : '#CDD2D8', ...(paid ? {} : { border: '1px solid rgba(0,0,0,0.08)' }) }} />
                      <h2 style={{ fontSize: 17, fontWeight: 600, margin: 0 }}>{displayName(sc.name)}</h2>
                      <span style={{ display: 'inline-flex', alignItems: 'center', padding: '4px 10px', borderRadius: 12, fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap', background: colors.grayBadgeBg, color: colors.grayBadgeText }}>{CAMPAIGN_STATUS_LABELS[sc.status]}</span>
                      <span style={{ cursor: 'pointer', display: 'inline-flex' }} onClick={() => openMemoPopover('campaign', sc.id, sc.memo)}>
                        <MemoIcon hasMemo={!!sc.memo} />
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <button style={{ padding: '6px 12px', background: 'none', border: '1px solid #CBD1D8', borderRadius: 7, fontSize: 12, fontWeight: 500, cursor: 'pointer', color: colors.textSecondary, fontFamily: 'var(--font)' }} onClick={() => openAddParticipant(sc.id)}>+ 참여자 추가</button>
                      <div style={{ position: 'relative' }}>
                        <MoreButton onClick={() => setCampaignMenuId(campaignMenuId === sc.id ? null : sc.id)} />
                        {campaignMenuId === sc.id && (
                          <Menu
                            onClose={() => setCampaignMenuId(null)}
                            items={[
                              { label: '캠페인 수정', onClick: () => openEditCampaign(sc) },
                              ...(sc.status !== 'completed' ? [{
                                label: '캠페인 완료', onClick: async () => {
                                  await fetch('/api/influencer/campaigns', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: sc.id, status: 'completed' }) });
                                  setCampaignMenuId(null); fetchCampaigns();
                                },
                              }] : [{
                                label: '캠페인 재개', onClick: async () => {
                                  await fetch('/api/influencer/campaigns', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: sc.id, status: 'active' }) });
                                  setCampaignMenuId(null); fetchCampaigns();
                                },
                              }]),
                              { label: '모든 참여자 진행 초기화', onClick: () => { setResetModal({ type: 'campaign', id: sc.id, name: sc.name, confirmName: sc.name }); setResetConfirmInput(''); setResetError(''); setCampaignMenuId(null); } },
                              { label: '캠페인 삭제', onClick: () => { openDeleteCampaign(sc); setCampaignMenuId(null); }, danger: true },
                            ]}
                          />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Meta line */}
                  <div style={{ fontSize: 12, fontWeight: 400, color: '#7C848D', marginBottom: 14 }}>
                    {metaItems.join(' · ')}
                  </div>

                  {/* Budget cards (paid only) */}
                  {paid && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginBottom: 18, maxWidth: 1100 }}>
                      <div style={{ background: '#F7F9FB', border: '1px solid #CBD1D8', borderRadius: 10, padding: '18px 20px', minHeight: 92, display: 'flex', flexDirection: 'column' as const, justifyContent: 'center' }}>
                        <div style={{ fontSize: 12, fontWeight: 500, color: '#7C848D', marginBottom: 6 }}>예산</div>
                        <div>
                          <span style={{ fontSize: 24, fontWeight: 600, lineHeight: '1.1' }}>{fmtNum(budget)}</span>
                          <span style={{ fontSize: 12, fontWeight: 400, color: '#7C848D', marginLeft: 2 }}>원</span>
                        </div>
                      </div>
                      <div style={{ background: '#F7F9FB', border: '1px solid #CBD1D8', borderRadius: 10, padding: '18px 20px', minHeight: 92, display: 'flex', flexDirection: 'column' as const, justifyContent: 'center' }}>
                        <div style={{ fontSize: 12, fontWeight: 500, color: '#7C848D', marginBottom: 6 }}>배정</div>
                        <div>
                          <span style={{ fontSize: 24, fontWeight: 600, lineHeight: '1.1' }}>{fmtNum(allocated)}</span>
                          <span style={{ fontSize: 12, fontWeight: 400, color: '#7C848D', marginLeft: 2 }}>원</span>
                        </div>
                      </div>
                      <div style={{ background: '#F7F9FB', border: '1px solid #CBD1D8', borderRadius: 10, padding: '18px 20px', minHeight: 92, display: 'flex', flexDirection: 'column' as const, justifyContent: 'center' }}>
                        <div style={{ fontSize: 12, fontWeight: 500, color: '#7C848D', marginBottom: 6 }}>소진</div>
                        <div>
                          <span style={{ fontSize: 24, fontWeight: 600, lineHeight: '1.1' }}>{burnPct}</span>
                          <span style={{ fontSize: 12, fontWeight: 400, color: '#7C848D', marginLeft: 2 }}>%</span>
                        </div>
                        <div style={{ height: 5, borderRadius: 3, marginTop: 9, background: '#E4E8EC' }}>
                          <div style={{ height: '100%', borderRadius: 3, width: `${Math.min(burnPct, 100)}%`, background: burnPct > 100 ? '#C08030' : '#8FAEE0' }} />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Campaign memo */}
                  {expandedMemo === sc.id && (
                    <div style={{ marginBottom: 12, padding: '10px 12px', background: colors.grayBadgeBg, borderRadius: 8 }}>
                      <textarea
                        style={{ ...inputStyle, minHeight: 48, fontSize: 13, background: '#FFFFFF' }}
                        value={campaignMemoEdit ?? sc.memo ?? ''}
                        onChange={(e) => setCampaignMemoEdit(e.target.value)}
                        onFocus={() => { if (campaignMemoEdit === null) setCampaignMemoEdit(sc.memo || ''); }}
                        placeholder="캠페인 메모"
                      />
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 6 }}>
                        <button style={{ ...btnSmall, fontSize: 11 }} onClick={() => { setExpandedMemo(null); setCampaignMemoEdit(null); }}>닫기</button>
                        <button style={{ ...btnSmall, fontSize: 11 }} onClick={async () => {
                          await fetch('/api/influencer/campaigns', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: sc.id, memo: campaignMemoEdit || null }) });
                          setExpandedMemo(null); setCampaignMemoEdit(null); fetchCampaigns();
                        }}>저장</button>
                      </div>
                    </div>
                  )}

                  {/* Table header */}
                  <div style={{
                    display: 'grid', gridTemplateColumns: gridCols,
                    gap: paid ? 8 : 12, paddingBottom: 8, alignItems: 'center',
                    borderBottom: '1px solid #CBD1D8',
                  }}>
                    {headers.map((h) => {
                      const isSortCol = h === '등록일';
                      return (
                        <span
                          key={h}
                          className={isSortCol ? 'sort-header' : undefined}
                          style={{
                            fontSize: 12,
                            color: isSortCol ? colors.textPrimary : '#7C848D',
                            fontWeight: 500,
                            textAlign: 'center',
                            ...(isSortCol ? { cursor: 'pointer', userSelect: 'none' as const, borderRadius: 4, padding: '2px 0' } : {}),
                          }}
                          onClick={isSortCol ? toggleCreatedAtSort : undefined}
                        >
                          {h}
                          {isSortCol && (
                            <span style={{ fontSize: 10, marginLeft: 2, display: 'inline-block', width: 12 }}>
                              {createdAtSort === 'asc' ? '↑' : '↓'}
                            </span>
                          )}
                        </span>
                      );
                    })}
                    <span />
                  </div>

                  {/* Table rows */}
                  {sorted.map((p, rowIdx) => {
                    const pName = p.name || p.display_name || '(채널명 미입력)';
                    const progress = progressMap.get(p.id)!;
                    const hasFee = paid && (p.fee || 0) > 0;

                    if (paid) {
                      return (
                        <div
                          key={p.id}
                          style={{
                            display: 'grid', gridTemplateColumns: gridCols,
                            gap: 8, height: 54, alignItems: 'center',
                            borderBottom: rowIdx < sorted.length - 1 ? '1px solid #E3E7EB' : 'none',
                            cursor: 'pointer',
                          }}
                          onClick={() => { setDetailPart(p); setDetailCampaign(sc); }}
                          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = '#F7F9FB'; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ''; }}
                        >
                          <div style={{ textAlign: 'center' }}>
                            <span style={{ fontSize: 13, color: colors.textMuted }}>{fmtRegDate(p.created_at)}</span>
                          </div>
                          <div style={{ minWidth: 0, textAlign: 'center' }}>
                            <div style={{ fontWeight: 600, fontSize: 13, color: pName !== '(채널명 미입력)' ? colors.textPrimary : colors.textMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                              {pName}
                              {p.memo && <MemoIcon hasMemo size={10} />}
                            </div>
                            {hasFee && <div style={{ fontSize: 11, fontWeight: 400, color: '#7C848D', marginTop: 1 }}>{fmtKRW(p.fee)}</div>}
                          </div>
                          <div>{renderConsentCell(p)}</div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{renderStepCell(p, 'proposal', progress, skip.skipDraft)}</div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{renderStepCell(p, 'roughCut', progress, skip.skipEdit)}</div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{renderStepCell(p, 'upload', progress, false)}</div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{renderSettlementCell(p, progress)}</div>
                          <div style={{ position: 'relative', display: 'flex', justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                            <MoreButton onClick={() => setPartMenuId(partMenuId === p.id ? null : p.id)} />
                            {partMenuId === p.id && (
                              <Menu
                                onClose={() => setPartMenuId(null)}
                                items={[
                                  { label: '참여자 수정', onClick: () => openEditParticipant(p) },
                                  ...(p.consent_token ? [{ label: '동의서 열기', onClick: () => window.open(getLinkUrl(p.consent_token!, 'consent'), '_blank') }] : []),
                                  { label: '모든 진행 기록 초기화', onClick: () => { setResetModal({ type: 'participant', id: p.id, name: (p.name || p.display_name || p.channel || ''), confirmName: (p.channel || p.name || p.display_name || '') }); setResetConfirmInput(''); setResetError(''); } },
                                  { label: '삭제', onClick: () => openDeleteParticipant(p), danger: true },
                                ]}
                              />
                            )}
                          </div>
                        </div>
                      );
                    } else {
                      const upInfo = progress.upload;
                      const upDone = upInfo.done;
                      const upCurrent = progress.currentStage === 'upload';
                      const upDateStr = upDone && upInfo.date ? fmtDate(upInfo.date) : null;
                      return (
                        <div
                          key={p.id}
                          style={{
                            display: 'grid', gridTemplateColumns: gridCols,
                            gap: 12, height: 54, alignItems: 'center',
                            borderBottom: rowIdx < sorted.length - 1 ? '1px solid #E3E7EB' : 'none',
                            cursor: 'pointer',
                          }}
                          onClick={() => { setDetailPart(p); setDetailCampaign(sc); }}
                          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = '#F7F9FB'; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = ''; }}
                        >
                          <div style={{ textAlign: 'center' }}>
                            <span style={{ fontSize: 13, color: colors.textMuted }}>{fmtRegDate(p.created_at)}</span>
                          </div>
                          <div style={{ minWidth: 0, textAlign: 'center' }}>
                            <div style={{ fontWeight: 600, fontSize: 13, color: pName !== '(채널명 미입력)' ? colors.textPrimary : colors.textMuted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                              {pName}
                              {p.memo && <MemoIcon hasMemo size={10} />}
                            </div>
                            <div style={{ fontSize: 11, fontWeight: 400, color: '#7C848D', marginTop: 1 }}>제품 제공</div>
                          </div>
                          <div>{renderConsentCell(p)}</div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, cursor: !upDone ? 'pointer' : undefined }}
                            onClick={!upDone ? (e: React.MouseEvent) => {
                              e.stopPropagation();
                              const kst = new Date(Date.now() + 9 * 3600000);
                              setEditStepModal({
                                participantId: p.id, step: 'upload', stepLabel: '업로드',
                                link: '', receivedDate: kst.toISOString().slice(0, 10), memo: '', noLink: false,
                                fileUrl: '', originalFilename: '', mimeType: '', fileSize: 0, contentType: '',
                              });
                              setEditStepError('');
                            } : undefined}>
                            {upDone ? (
                              <><span style={{ width: 8, height: 8, borderRadius: '50%', background: '#86C9A8', flexShrink: 0 }} /><span style={{ fontSize: 13, fontWeight: 500, color: colors.textPrimary }}>완료</span></>
                            ) : upCurrent ? (
                              <>
                                <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#CDD2D8', flexShrink: 0, border: '1px solid rgba(0,0,0,0.08)' }} />
                                <span style={{ fontSize: 13, fontWeight: 500, color: colors.textPrimary }}>대기</span>
                              </>
                            ) : (
                              <span style={{ fontSize: 13, fontWeight: 400, color: '#C4CAD1' }}>—</span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            {upDateStr ? (
                              p.published_url ? (
                                <a href={p.published_url} target="_blank" rel="noopener noreferrer"
                                   style={{ fontSize: 13, fontWeight: 500, color: colors.textPrimary, textDecoration: 'none', borderBottom: '1px solid #C9CED4', paddingBottom: 1 }}>{upDateStr}</a>
                              ) : (
                                <span style={{ fontSize: 13, fontWeight: 500, color: colors.textPrimary }}>{upDateStr}</span>
                              )
                            ) : (
                              <span style={{ fontSize: 13, fontWeight: 400, color: '#C4CAD1' }}>—</span>
                            )}
                          </div>
                          <div style={{ position: 'relative', display: 'flex', justifyContent: 'center' }} onClick={e => e.stopPropagation()}>
                            <MoreButton onClick={() => setPartMenuId(partMenuId === p.id ? null : p.id)} />
                            {partMenuId === p.id && (
                              <Menu
                                onClose={() => setPartMenuId(null)}
                                items={[
                                  { label: '참여자 수정', onClick: () => openEditParticipant(p) },
                                  ...(p.consent_token ? [{ label: '동의서 열기', onClick: () => window.open(getLinkUrl(p.consent_token!, 'consent'), '_blank') }] : []),
                                  { label: '모든 진행 기록 초기화', onClick: () => { setResetModal({ type: 'participant', id: p.id, name: (p.name || p.display_name || p.channel || ''), confirmName: (p.channel || p.name || p.display_name || '') }); setResetConfirmInput(''); setResetError(''); } },
                                  { label: '삭제', onClick: () => openDeleteParticipant(p), danger: true },
                                ]}
                              />
                            )}
                          </div>
                        </div>
                      );
                    }
                  })}

                  {/* Empty state */}
                  {parts.length === 0 && (
                    <div style={{ padding: '40px 0', textAlign: 'center' }}>
                      <p style={{ fontSize: 13, color: colors.textMuted }}>참여자가 없습니다</p>
                    </div>
                  )}
                </div>
              );
            })() : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', minHeight: 400 }}>
                <div style={{ textAlign: 'center' }}>
                  <p style={{ fontSize: 15, color: colors.textMuted }}>
                    {campaigns.length === 0 && !loading ? '등록된 캠페인이 없습니다' : !loading ? '캠페인을 선택하세요' : ''}
                  </p>
                  {campaigns.length === 0 && !loading && (
                    <p style={{ fontSize: 12, color: colors.textMuted, marginTop: 4 }}>&quot;+ 캠페인&quot; 버튼으로 시작하세요</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        {/* Campaign Create/Edit Modal */}
        {showCampaignModal && (
          <div style={modalOverlay} onMouseDown={(e) => { mouseDownRef.current = e.target; }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) setShowCampaignModal(false); }}>
            <div style={modalContent}>
              <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 20 }}>{editCampaignId ? '캠페인 수정' : '캠페인 생성'}</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                  <label style={labelStyle}>캠페인 이름 *</label>
                  <input style={inputStyle} value={campaignForm.name} onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })} />
                </div>
                <div>
                  <label style={labelStyle}>협업 유형 *</label>
                  <select style={inputStyle} value={campaignForm.collab_type} onChange={(e) => setCampaignForm({ ...campaignForm, collab_type: e.target.value as CollabType })}>
                    {(Object.entries(COLLAB_TYPE_LABELS) as [CollabType, string][]).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div>
                    <label style={labelStyle}>월</label>
                    <input type="month" style={inputStyle} value={campaignForm.month} onChange={(e) => setCampaignForm({ ...campaignForm, month: e.target.value })} />
                  </div>
                  <div>
                    <label style={labelStyle}>상태</label>
                    <select style={inputStyle} value={campaignForm.status} onChange={(e) => setCampaignForm({ ...campaignForm, status: e.target.value as CampaignStatus })}>
                      {(Object.entries(CAMPAIGN_STATUS_LABELS) as [CampaignStatus, string][]).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>예산 (원)</label>
                  <input type="number" style={inputStyle} value={campaignForm.budget} onChange={(e) => setCampaignForm({ ...campaignForm, budget: parseInt(e.target.value) || 0 })} />
                </div>
                <div>
                  <label style={labelStyle}>메모</label>
                  <textarea style={{ ...inputStyle, minHeight: 60 }} value={campaignForm.memo} onChange={(e) => setCampaignForm({ ...campaignForm, memo: e.target.value })} />
                </div>
              </div>
              {campaignError && (
                <div style={{ marginTop: 12, padding: '8px 12px', background: '#FBE9E8', borderRadius: 6, fontSize: 13, color: '#8F3A37' }}>
                  {campaignError}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 20 }}>
                <button style={btnGhost} onClick={() => { setShowCampaignModal(false); setCampaignError(''); }} disabled={campaignSaving}>취소</button>
                <button style={btnPrimary} onClick={handleSaveCampaign} disabled={!campaignForm.name.trim() || campaignSaving}>
                  {campaignSaving ? '저장 중...' : (editCampaignId ? '저장' : '생성')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Add/Edit Participant Modal */}
        {showPartModal && (
          <div style={modalOverlay} onMouseDown={(e) => { mouseDownRef.current = e.target; }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) setShowPartModal(false); }}>
            <div style={modalContent}>
              <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 20 }}>{editPartId ? '참여자 수정' : '참여자 추가'}</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                  <label style={labelStyle}>이름 * <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>채널명 입력</span></label>
                  <input style={inputStyle} value={partForm.name} onChange={(e) => setPartForm({ ...partForm, name: e.target.value })} />
                </div>
                <div>
                  <label style={labelStyle}>표시명</label>
                  <input style={inputStyle} value={partForm.display_name} onChange={(e) => setPartForm({ ...partForm, display_name: e.target.value })} placeholder="동의서/정산서에 표시될 이름" />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div>
                    <label style={labelStyle}>채널</label>
                    <select style={inputStyle} value={partForm.channel} onChange={(e) => setPartForm({ ...partForm, channel: e.target.value })}>
                      <option value="">선택</option>
                      {(Object.entries(CHANNEL_LABELS) as [Channel, string][]).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>프로필 URL</label>
                    <input style={inputStyle} value={partForm.profile_url} onChange={(e) => setPartForm({ ...partForm, profile_url: e.target.value })} placeholder="https://..." />
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>협업 유형 *</label>
                  <select style={inputStyle} value={partForm.collab_type} onChange={(e) => setPartForm({ ...partForm, collab_type: e.target.value as CollabType })}>
                    {(Object.entries(COLLAB_TYPE_LABELS) as [CollabType, string][]).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                {isPaidCollab(partForm.collab_type) && (
                  <div style={{ display: 'grid', gridTemplateColumns: partForm.collab_type === 'fixed_fee_rs' ? '1fr 1fr' : '1fr', gap: 12 }}>
                    <div>
                      <label style={labelStyle}>고료 (원)</label>
                      <input type="number" style={inputStyle} value={partForm.fee} onChange={(e) => setPartForm({ ...partForm, fee: parseInt(e.target.value) || 0 })} />
                    </div>
                    {partForm.collab_type === 'fixed_fee_rs' && (
                      <div>
                        <label style={labelStyle}>RS 비율 (%)</label>
                        <input type="number" step="0.1" style={inputStyle} value={partForm.rs_ratio} onChange={(e) => setPartForm({ ...partForm, rs_ratio: e.target.value })} placeholder="예: 10" />
                        <div style={hintStyle}>매출 대비 추가 지급 비율</div>
                      </div>
                    )}
                  </div>
                )}
                <div>
                  <label style={labelStyle}>제공 제품</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                    {[...settingsSets.map((s) => s.name), ...settingsProducts.map((p) => p.name)].filter((n) => n.trim()).map((name) => {
                      const selected = partForm.product_set_name ? partForm.product_set_name.split(',') : [];
                      const active = selected.includes(name);
                      return (
                        <button key={name} style={toggleChipStyle(active)} onClick={() => toggleProductSet(name)}>{name}</button>
                      );
                    })}
                  </div>
                  {settingsProducts.length === 0 && settingsSets.length === 0 && <p style={hintStyle}>설정 &gt; 제품 관리에서 제품을 먼저 등록하세요</p>}
                </div>
                <div>
                  <label style={labelStyle}>콘텐츠 형식</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                    {(Object.entries(CONTENT_FORMAT_LABELS) as [ContentFormat, string][]).map(([k, v]) => (
                      <button key={k} style={toggleChipStyle(partForm.content_formats.some((f) => f.format === k))} onClick={() => toggleContentFormat(k)}>{v}</button>
                    ))}
                  </div>
                  {partForm.content_formats.length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {partForm.content_formats.map((cf, i) => (
                          <div key={cf.format} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                            <span style={{ color: 'var(--text-secondary)' }}>{cf.format === 'other' && cf.custom_label ? cf.custom_label : CONTENT_FORMAT_LABELS[cf.format]}</span>
                            <input type="number" min={1} style={{ ...inputStyle, width: 50, padding: '4px 6px', textAlign: 'center' }} value={cf.count} onChange={(e) => {
                              const next = [...partForm.content_formats];
                              next[i] = { ...next[i], count: parseInt(e.target.value) || 1 };
                              setPartForm({ ...partForm, content_formats: next });
                            }} />
                            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>건</span>
                          </div>
                        ))}
                      </div>
                      {partForm.content_formats.some((f) => f.format === 'other') && (
                        <input style={inputStyle} placeholder="직접 입력 (예: 블로그 포스팅)" value={partForm.content_formats.find((f) => f.format === 'other')?.custom_label || ''} onChange={(e) => {
                          const next = partForm.content_formats.map((f) => f.format === 'other' ? { ...f, custom_label: e.target.value } : f);
                          setPartForm({ ...partForm, content_formats: next });
                        }} />
                      )}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" id="secondary_use" checked={partForm.secondary_use} onChange={(e) => setPartForm({ ...partForm, secondary_use: e.target.checked })} />
                  <label htmlFor="secondary_use" style={{ fontSize: 13, color: 'var(--text-secondary)', cursor: 'pointer' }}>2차 활용</label>
                </div>
                {partForm.secondary_use && (
                  <div>
                    <label style={labelStyle}>활용 기간</label>
                    <input style={inputStyle} value={partForm.secondary_use_period} onChange={(e) => setPartForm({ ...partForm, secondary_use_period: e.target.value })} placeholder="예: 1개월, 3개월" />
                  </div>
                )}
                <div>
                  <label style={labelStyle}>메모</label>
                  <textarea style={{ ...inputStyle, minHeight: 60 }} value={partForm.memo} onChange={(e) => setPartForm({ ...partForm, memo: e.target.value })} />
                </div>
              </div>
              {partError && (
                <div style={{ marginTop: 12, padding: '8px 12px', background: '#FBE9E8', borderRadius: 6, fontSize: 13, color: '#8F3A37' }}>
                  {partError}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 20 }}>
                <button style={btnGhost} onClick={() => { setShowPartModal(false); setPartError(''); }} disabled={partSaving}>취소</button>
                <button style={btnPrimary} onClick={handleSaveParticipant} disabled={!partForm.name.trim() || partSaving}>
                  {partSaving ? '저장 중...' : (editPartId ? '저장' : '추가')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Detail Panel */}
        <Drawer
          open={!!detailPart}
          onClose={() => { setDetailPart(null); setDetailCampaign(null); }}
          title={detailPart?.name || detailPart?.display_name || '(채널명 미입력)'}
          sub={detailPart ? [detailPart.handle ? `@${detailPart.handle}` : null, detailPart.channel ? CHANNEL_LABELS[detailPart.channel] : null].filter(Boolean).join(' · ') : undefined}
        >
          {detailPart && (<>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
                <Btn size="sm" onClick={() => { setDetailPart(null); openEditParticipant(detailPart); }}>수정</Btn>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 16px', fontSize: 13, marginBottom: 20 }}>
                <div><span style={{ color: 'var(--text-info)' }}>채널:</span> {detailPart.channel ? CHANNEL_LABELS[detailPart.channel] : '-'}</div>
                <div><span style={{ color: 'var(--text-info)' }}>협업유형:</span> {(() => { const ct = detailPart.collab_type || detailCampaign?.collab_type || ((detailPart.fee || 0) > 0 ? 'fixed_fee' : 'free_seeding'); return COLLAB_TYPE_LABELS[ct as CollabType] || '-'; })()}</div>
                <div><span style={{ color: 'var(--text-info)' }}>프로필:</span> {detailPart.profile_url ? <a href={detailPart.profile_url} target="_blank" rel="noopener noreferrer" style={{ color: '#4A7DB5' }}>링크</a> : '-'}</div>
                <div><span style={{ color: 'var(--text-info)' }}>제공제품:</span> {(() => { const raw = detailPart.product_set_name || detailPart.product || ''; const items = raw ? raw.split(',') : []; if (items.length === 0) return '-'; if (items.length <= 2) return items.join(', '); return `${items[0]} 외 ${items.length - 1}`; })()}</div>
                <div><span style={{ color: 'var(--text-info)' }}>콘텐츠:</span> {formatContentFormats(detailPart.content_formats ?? []) || (detailPart.post_type ? `${CONTENT_FORMAT_LABELS[detailPart.post_type as ContentFormat] ?? detailPart.post_type} ${detailPart.post_count ?? 1}건` : '-')}</div>
                <div><span style={{ color: 'var(--text-info)' }}>고료:</span> {fmtKRW(detailPart.fee)}</div>
                <div><span style={{ color: 'var(--text-info)' }}>2차 활용:</span> {detailPart.secondary_use ? `예 (${detailPart.secondary_use_period || '-'})` : '아니오'}</div>
                {detailPart.rs_ratio != null && <div><span style={{ color: 'var(--text-info)' }}>RS 비율:</span> {detailPart.rs_ratio}%</div>}
                <div><span style={{ color: 'var(--text-info)' }}>연락처:</span> {detailPart.phone || '-'}</div>
                <div style={{ gridColumn: '1 / -1' }}><span style={{ color: 'var(--text-info)' }}>메모:</span> {detailPart.memo || '-'}</div>
              </div>
              {(detailPart.delivery_name || detailPart.delivery_phone || detailPart.delivery_address || detailPart.delivery_address_base) && (
                <div style={{ marginBottom: 16, padding: '12px', background: '#F2F4F7', borderRadius: 8, fontSize: 13 }}>
                  <div style={{ fontWeight: 600, marginBottom: 6, color: 'var(--text-secondary)' }}>배송 정보</div>
                  <div><span style={{ color: 'var(--text-info)' }}>수령인:</span> {detailPart.delivery_name || '-'}</div>
                  <div><span style={{ color: 'var(--text-info)' }}>연락처:</span> {detailPart.delivery_phone || '-'}</div>
                  <div><span style={{ color: 'var(--text-info)' }}>주소:</span> {detailPart.delivery_address || [detailPart.delivery_postal_code, detailPart.delivery_address_base, detailPart.delivery_address_detail].filter(Boolean).join(' ') || '-'}</div>
                </div>
              )}
              {/* ── 일정 섹션 ── */}
              {(() => {
                const ct = detailPart.collab_type || detailCampaign?.collab_type || ((detailPart.fee || 0) > 0 ? 'fixed_fee' : 'free_seeding');
                const paid = isPaidCollab(ct);
                const hasDates = paid
                  ? (detailPart.planned_draft_date || detailPart.planned_edit_date || detailPart.planned_upload_date)
                  : detailPart.planned_upload_date;
                if (!hasDates) return null;

                const cDraft = detailPart.confirmed_draft_date;
                const cEdit = detailPart.confirmed_edit_date;
                const cUpload = detailPart.confirmed_upload_date;
                const pDraft = detailPart.planned_draft_date;
                const pEdit = detailPart.planned_edit_date;
                const pUpload = detailPart.planned_upload_date;

                const hasProposed = paid ? (pDraft || pEdit || pUpload) : pUpload;
                const hasConfirmed = paid ? (cDraft || cEdit || cUpload) : cUpload;
                const canConfirm = hasProposed && !hasConfirmed;

                const handleConfirmDates = async () => {
                  const updates: Record<string, unknown> = {};
                  if (paid && pDraft) updates.confirmed_draft_date = pDraft;
                  if (paid && pEdit) updates.confirmed_edit_date = pEdit;
                  if (pUpload) updates.confirmed_upload_date = pUpload;
                  // Date order validation
                  const dates = [updates.confirmed_draft_date, updates.confirmed_edit_date, updates.confirmed_upload_date].filter(Boolean) as string[];
                  for (let i = 1; i < dates.length; i++) {
                    if (dates[i] < dates[i - 1]) {
                      alert('일정 순서가 올바르지 않습니다. (기획안 ≤ 가편집본 ≤ 업로드)');
                      return;
                    }
                  }
                  await handleUpdateParticipant(detailPart.id, updates);
                };

                const dateLabel = (confirmed: string | null, proposed: string | null) => {
                  if (confirmed) return <span style={{ color: 'var(--text-primary)' }}>{confirmed}</span>;
                  if (proposed) return <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>{proposed} <span style={{ fontSize: 11 }}>(미확정)</span></span>;
                  return <span style={{ color: 'var(--text-muted)' }}>-</span>;
                };

                return (
                  <div style={{ marginBottom: 16, fontSize: 13 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>일정</span>
                      {canConfirm && (
                        <button onClick={handleConfirmDates} style={{ fontSize: 11, padding: '2px 8px', border: '1px solid var(--accent)', borderRadius: 6, background: 'var(--accent-light)', color: 'var(--accent)', cursor: 'pointer', fontFamily: 'var(--font)', fontWeight: 500 }}>
                          일정 확정
                        </button>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: paid ? '1fr 1fr 1fr' : '1fr', gap: 8 }}>
                      {paid && <div><span style={{ color: 'var(--text-info)' }}>기획안:</span> {dateLabel(cDraft, pDraft)}</div>}
                      {paid && <div><span style={{ color: 'var(--text-info)' }}>가편집본:</span> {dateLabel(cEdit, pEdit)}</div>}
                      <div><span style={{ color: 'var(--text-info)' }}>업로드:</span> {dateLabel(cUpload, pUpload)}</div>
                    </div>
                  </div>
                );
              })()}
              {/* ── 진행 ── */}
              {(() => {
                const ct = detailPart.collab_type || detailCampaign?.collab_type || ((detailPart.fee || 0) > 0 ? 'fixed_fee' : 'free_seeding');
                const paid = isPaidCollab(ct);
                const skip = getSkipConfig({ collab_type: ct } as { collab_type: string });
                const progress = getParticipantProgress(detailPart as unknown as Record<string, unknown>, detailPart._deliverables || {}, skip);

                const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });
                const dlvKeyMap: Record<string, string> = { proposal: 'draft', roughCut: 'edit', upload: 'upload' };
                const stepLabel: Record<string, string> = { consent: '동의서', proposal: '기획안', roughCut: '가편집본', upload: '업로드', settlement: '정산' };

                type StepKey = 'consent' | 'proposal' | 'roughCut' | 'upload' | 'settlement';
                const visibleSteps: StepKey[] = ['consent'];
                if (!skip.skipDraft) visibleSteps.push('proposal');
                if (!skip.skipEdit) visibleSteps.push('roughCut');
                visibleSteps.push('upload');
                if (paid) visibleSteps.push('settlement');

                const renderDetailStep = (key: StepKey) => {
                  const label = stepLabel[key];
                  const isCurrentStage = progress.currentStage === key;

                  // Consent
                  if (key === 'consent') {
                    const done = progress.consent.done;
                    const dateStr = progress.consent.date ? fmtDate(progress.consent.date) : null;
                    return (
                      <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, padding: '4px 0', borderRadius: 6 }}>
                        <span style={{ width: 16, textAlign: 'center', fontSize: 13 }}>{done ? <span style={{ color: '#22C55E' }}>✓</span> : <span style={{ color: '#C4CAD1' }}>○</span>}</span>
                        <span style={{ flex: 1, color: done ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                          {label}
                          {done && dateStr && <span style={{ fontSize: 11, color: 'var(--text-info)', marginLeft: 6 }}>{dateStr}</span>}
                        </span>
                        {done && detailPart.consent_token && (
                          <button onClick={() => window.open(getLinkUrl(detailPart.consent_token!, 'consent'), '_blank')}
                            style={{ fontSize: 11, padding: '1px 6px', border: '1px solid var(--border)', borderRadius: 4, background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'var(--font)', flexShrink: 0 }}>열기</button>
                        )}
                        {!done && !detailPart.consent_token && (
                          <button onClick={() => handleUpdateParticipant(detailPart.id, { generate_consent_token: true })}
                            style={{ fontSize: 11, padding: '1px 8px', border: 'none', borderRadius: 4, background: '#1A1D21', color: '#fff', cursor: 'pointer', fontFamily: 'var(--font)', flexShrink: 0 }}>발송</button>
                        )}
                      </div>
                    );
                  }

                  // Settlement
                  if (key === 'settlement') {
                    const isPaid = progress.settlement.status === 'paid';
                    const sd = getSettlementDisplayStatus(detailPart.settlement_status, !!detailPart.published_url);
                    const sDotMap2: Record<string, string> = {
                      paid: DOT.green,
                      payment_waiting: DOT.blue,
                      payment_requested: DOT.blue,
                      docs_submitted: DOT.teal,
                      docs_requested: DOT.orange,
                      expired: DOT.orange,
                    };
                    const dc2 = sDotMap2[detailPart.settlement_status || ''] || DOT.gray;
                    return (
                      <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, padding: '4px 0', borderRadius: 6 }}>
                        <span style={{ width: 16, textAlign: 'center', fontSize: 13 }}>{isPaid ? <span style={{ color: colors.mint }}>✓</span> : <span style={{ color: '#C4CAD1' }}>○</span>}</span>
                        <span style={{ flex: 1, color: isPaid ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                          {label}
                          <span style={{ ...dotWrap, marginLeft: 6 }}><span style={dot(dc2)} /><span style={dotTxt}>{sd.label}</span></span>
                        </span>
                        {detailPart.settlement_token && (
                          <>
                            <button onClick={() => copyToClipboard(getLinkUrl(detailPart.settlement_token!, 'settlement'))}
                              style={{ fontSize: 11, padding: '1px 6px', border: '1px solid var(--border)', borderRadius: 4, background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'var(--font)', flexShrink: 0 }}>복사</button>
                            <button onClick={() => window.open(getLinkUrl(detailPart.settlement_token!, 'settlement'), '_blank')}
                              style={{ fontSize: 11, padding: '1px 6px', border: '1px solid var(--border)', borderRadius: 4, background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'var(--font)', flexShrink: 0 }}>열기</button>
                          </>
                        )}
                      </div>
                    );
                  }

                  // Proposal / RoughCut / Upload
                  const info = progress[key as 'proposal' | 'roughCut' | 'upload'];
                  const dlvKey = dlvKeyMap[key];
                  const dlv = (detailPart._deliverables || {})[dlvKey];
                  const done = info.done;
                  const dateStr = info.date ? fmtDate(info.date) : null;
                  const linkUrl = info.url;

                  return (
                    <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, padding: '4px 0', borderRadius: 6 }}>
                      <span style={{ width: 16, textAlign: 'center', fontSize: 13 }}>{done ? <span style={{ color: '#22C55E' }}>✓</span> : <span style={{ color: '#C4CAD1' }}>○</span>}</span>
                      <span style={{ flex: 1, color: done ? 'var(--text-secondary)' : 'var(--text-muted)' }}>
                        {label}
                        {done && dateStr && <span style={{ fontSize: 11, color: 'var(--text-info)', marginLeft: 6 }}>{dateStr}</span>}
                      </span>
                      {done && linkUrl && (
                        <button onClick={() => window.open(linkUrl, '_blank')}
                          style={{ fontSize: 11, padding: '1px 6px', border: '1px solid var(--border)', borderRadius: 4, background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'var(--font)', flexShrink: 0 }}>열기</button>
                      )}
                      {done && (
                        <button onClick={() => {
                          const kst = new Date(Date.now() + 9 * 3600000);
                          setEditStepModal({
                            participantId: detailPart.id, step: dlvKey, stepLabel: label,
                            link: (dlv?.link_url as string) || '', receivedDate: info.date?.slice(0, 10) || kst.toISOString().slice(0, 10),
                            memo: (dlv?.memo as string) || '', noLink: false,
                            fileUrl: (dlv?.file_url as string) || '', originalFilename: (dlv?.original_filename as string) || '',
                            mimeType: (dlv?.mime_type as string) || '', fileSize: (dlv?.file_size as number) || 0,
                            contentType: (dlv?.content_type as string) || '',
                          });
                          setEditStepError('');
                        }}
                          style={{ fontSize: 11, padding: '1px 6px', border: '1px solid var(--border)', borderRadius: 4, background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'var(--font)', flexShrink: 0 }}>수정</button>
                      )}
                      {done && (
                        <button onClick={() => { setUndoConfirmModal({ participantId: detailPart.id, step: dlvKey, stepLabel: label }); setUndoConfirmError(''); }}
                          style={{ fontSize: 11, padding: '1px 6px', border: '1px solid var(--border)', borderRadius: 4, background: 'transparent', color: '#B03F3B', cursor: 'pointer', fontFamily: 'var(--font)', flexShrink: 0 }}>삭제</button>
                      )}
                      {!done && isCurrentStage && (
                        <button onClick={() => {
                          const kst = new Date(Date.now() + 9 * 3600000);
                          setEditStepModal({
                            participantId: detailPart.id, step: dlvKey, stepLabel: label,
                            link: '', receivedDate: kst.toISOString().slice(0, 10), memo: '', noLink: false,
                            fileUrl: '', originalFilename: '', mimeType: '', fileSize: 0, contentType: '',
                          });
                          setEditStepError('');
                        }}
                          style={{ fontSize: 11, padding: '1px 8px', border: 'none', borderRadius: 4, background: '#1A1D21', color: '#fff', cursor: 'pointer', fontFamily: 'var(--font)', flexShrink: 0 }}>등록</button>
                      )}
                    </div>
                  );
                };

                return (
                  <div style={{ marginBottom: 16, fontSize: 13 }}>
                    <div style={{ fontWeight: 600, marginBottom: 8, color: 'var(--text-secondary)' }}>진행</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {visibleSteps.map(renderDetailStep)}
                    </div>
                  </div>
                );
              })()}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16, marginBottom: 16 }}></div>
              <div style={{ marginBottom: 16 }}>
                <label style={labelStyle}>상태 변경</label>
                <CustomSelect
                  value={detailPart.status}
                  onChange={(v) => handleUpdateParticipant(detailPart.id, { status: v })}
                  options={Object.entries(PARTICIPANT_STATUS_LABELS).map(([k, v]) => ({ value: k, label: v }))}
                  size="md"
                />
              </div>
              <div style={{ marginBottom: 16 }}>
                <label style={labelStyle}>게시 URL</label>
                <input style={inputStyle} key={detailPart.id + '-url'} defaultValue={detailPart.published_url || ''} onBlur={(e) => {
                  const newUrl = e.target.value.trim();
                  if (newUrl !== (detailPart.published_url || '')) {
                    handleUpdateParticipant(detailPart.id, { published_url: newUrl || null });
                    // Also sync deliverable link_url via check-step
                    if (detailPart.uploaded_at) {
                      fetch('/api/influencer/participants/check-step', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          participant_id: detailPart.id,
                          step: 'upload',
                          link: newUrl,
                          received_at: detailPart.uploaded_at,
                        }),
                      }).then(() => fetchCampaigns());
                    }
                  }
                }} placeholder="https://..." />
              </div>
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16, marginBottom: 16 }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>동의서</h3>
                <div style={{ display: 'flex', gap: 16, fontSize: 13, marginBottom: 12 }}>
                  <div><span style={{ color: 'var(--text-info)' }}>상태:</span> {detailPart.consent_status === 'not_sent' ? '미발송' : detailPart.consent_status === 'sent' ? '발송됨' : detailPart.consent_status === 'agreed' ? '회수완료' : '만료'}</div>
                  {detailPart.consent_agreed_at && <div><span style={{ color: 'var(--text-info)' }}>동의일:</span> {new Date(detailPart.consent_agreed_at).toLocaleDateString('ko-KR')}</div>}
                </div>
                {detailPart.consent_status === 'agreed' && (
                  <div style={{ background: '#F2F4F7', borderRadius: 8, padding: '10px 12px', fontSize: 12, marginBottom: 12, lineHeight: 1.8 }}>
                    <div style={{ color: '#8E959D' }}>&#10003; 개인정보 수집 및 이용 동의</div>
                    <div style={{ color: '#8E959D' }}>&#10003; 광고 표시 동의</div>
                    <div style={{ color: '#8E959D' }}>&#10003; 진행 조건 동의</div>
                    {detailPart.secondary_use && <div style={{ color: '#8E959D' }}>&#10003; 2차 활용 동의</div>}
                    <a
                      href={`/influencer/consents?open=${detailPart.id}`}
                      style={{ display: 'inline-block', marginTop: 6, fontSize: 12, color: '#4A7DB5', textDecoration: 'none', fontWeight: 500 }}
                    >
                      동의서 전체 보기 &rarr;
                    </a>
                  </div>
                )}
                {detailPart.consent_token ? (
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <button style={btnSmall} onClick={() => copyToClipboard(getLinkUrl(detailPart.consent_token!, 'consent'))}>복사</button>
                    <button style={{ ...btnSmall, background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)' }} onClick={() => window.open(getLinkUrl(detailPart.consent_token!, 'consent'), '_blank')}>열기</button>
                  </div>
                ) : detailPart.consent_status !== 'agreed' ? (
                  <button style={btnGhost} onClick={() => handleUpdateParticipant(detailPart.id, { generate_consent_token: true })}>동의서 링크 생성</button>
                ) : null}
              </div>
              {(isPaidCollab(detailPart.collab_type) || isPaidCollab(detailCampaign?.collab_type)) && (
                <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16 }}>
                  <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>정산</h3>
                  <div style={{ display: 'flex', gap: 16, fontSize: 13, marginBottom: 12 }}>
                    <div><span style={{ color: 'var(--text-info)' }}>상태:</span> {SETTLEMENT_STAGE_LABELS[getSettlementStatus(detailPart)]}</div>
                  </div>
                  {(detailPart.settlement_status === 'docs_submitted' || detailPart.settlement_status === 'payment_requested' || detailPart.settlement_status === 'paid') && (detailPart.bank_name || detailPart.bank_holder) && (
                    <div style={{ background: '#F2F4F7', borderRadius: 8, padding: '10px 12px', fontSize: 12, marginBottom: 12, lineHeight: 1.8 }}>
                      {detailPart.bank_name && <div style={{ color: '#555' }}><span style={{ color: '#8E959D' }}>은행:</span> {detailPart.bank_name}</div>}
                      {detailPart.bank_holder && <div style={{ color: '#555' }}><span style={{ color: '#8E959D' }}>예금주:</span> {detailPart.bank_holder}</div>}
                      {detailPart.business_name && <div style={{ color: '#555' }}><span style={{ color: '#8E959D' }}>사업자명:</span> {detailPart.business_name}</div>}
                    </div>
                  )}
                  <div>
                    {detailPart.settlement_status === 'paid' ? (
                      <>
                        <span style={{ fontSize: 13, color: '#16A34A' }}>지급 완료</span>
                        {detailPart.settlement_token && (
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8 }}>
                            <button style={btnSmall} onClick={() => copyToClipboard(getLinkUrl(detailPart.settlement_token!, 'settlement'))}>링크 복사</button>
                            <button style={{ ...btnSmall, background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)' }} onClick={() => window.open(getLinkUrl(detailPart.settlement_token!, 'settlement'), '_blank')}>정산서 보기</button>
                          </div>
                        )}
                      </>
                    ) : detailPart.settlement_status === 'docs_submitted' || detailPart.settlement_status === 'payment_requested' ? (
                      <>
                        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>정산 정보 회수 완료</span>
                        {detailPart.settlement_token && (
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8 }}>
                            <button style={btnSmall} onClick={() => copyToClipboard(getLinkUrl(detailPart.settlement_token!, 'settlement'))}>링크 복사</button>
                            <button style={{ ...btnSmall, background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)' }} onClick={() => window.open(getLinkUrl(detailPart.settlement_token!, 'settlement'), '_blank')}>정산서 보기</button>
                          </div>
                        )}
                      </>
                    ) : detailPart.settlement_token ? (
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <button style={btnSmall} onClick={() => copyToClipboard(getLinkUrl(detailPart.settlement_token!, 'settlement'))}>복사</button>
                        <button style={{ ...btnSmall, background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)' }} onClick={() => window.open(getLinkUrl(detailPart.settlement_token!, 'settlement'), '_blank')}>열기</button>
                      </div>
                    ) : (
                      <button
                        style={detailPart.published_url ? btnGhost : { ...btnGhost, opacity: 0.4, cursor: 'not-allowed' }}
                        disabled={!detailPart.published_url}
                        title={!detailPart.published_url ? '업로드 확인 후 발급' : undefined}
                        onClick={() => handleUpdateParticipant(detailPart.id, { generate_settlement_token: true })}
                      >정산서 링크 생성</button>
                    )}
                  </div>
                </div>
              )}
          </>)}
        </Drawer>
        {/* Upload Confirmation Modal */}
        {showUploadModal && (
          <div style={modalOverlay} onMouseDown={(e) => { mouseDownRef.current = e.target; }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) setShowUploadModal(false); }}>
            <div style={{ ...modalContent, width: 440 }}>
              <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 20 }}>업로드 확인</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                  <label style={labelStyle}>업로드일</label>
                  <DatePicker value={uploadForm.upload_date} onChange={(v) => setUploadForm({ ...uploadForm, upload_date: v })} placeholder="날짜 선택" />
                </div>
                <div>
                  <label style={labelStyle}>콘텐츠 URL *</label>
                  <input style={inputStyle} value={uploadForm.content_url} onChange={(e) => setUploadForm({ ...uploadForm, content_url: e.target.value })} placeholder="https://instagram.com/reel/..." />
                </div>
              </div>
              {uploadError && (
                <div style={{ marginTop: 12, padding: '8px 12px', background: '#FBE9E8', borderRadius: 6, fontSize: 13, color: '#8F3A37' }}>
                  {uploadError}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 20 }}>
                <button style={btnGhost} onClick={() => { setShowUploadModal(false); setUploadError(''); }} disabled={uploadSaving}>취소</button>
                <button style={btnPrimary} onClick={handleUploadConfirm} disabled={!uploadForm.content_url.trim() || uploadSaving}>
                  {uploadSaving ? '저장 중...' : '확인'}
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Delete Confirmation Modal */}
        {deleteModal && (
          <div style={modalOverlay} onMouseDown={(e) => { mouseDownRef.current = e.target; }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) setDeleteModal(null); }}>
            <div style={{ ...modalContent, width: 420 }}>
              <h2 style={{ fontSize: 18, fontWeight: 600, marginBottom: 16 }}>
                {deleteModal.type === 'campaign' ? '캠페인 삭제' : '참여자 삭제'}
              </h2>
              <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginBottom: 16 }}>
                <strong style={{ color: 'var(--text-primary)' }}>{deleteModal.name}</strong>
                {deleteModal.type === 'campaign' ? '을(를) 삭제합니다.' : '을(를) 삭제합니다.'}
              </div>
              {deleteModal.type === 'campaign' && deleteModal.participantCount > 0 && (
                <div style={{ background: '#F2F4F7', borderRadius: 8, padding: '12px 14px', fontSize: 13, marginBottom: 16, lineHeight: 1.8 }}>
                  <div>참여자 <strong>{deleteModal.participantCount}명</strong> 함께 삭제</div>
                  {deleteModal.consentCount > 0 && <div>동의서 회수 <strong>{deleteModal.consentCount}건</strong></div>}
                </div>
              )}
              {deleteModal.hasSettlement && (
                <div style={{ marginBottom: 16 }}>
                  <div style={{ background: '#FFF7ED', borderRadius: 8, padding: '10px 14px', fontSize: 13, marginBottom: 12, color: '#92400E', lineHeight: 1.6 }}>
                    기록이 있는 {deleteModal.type === 'campaign' ? '캠페인' : '참여자'}입니다.
                    <strong> 보관 처리</strong>를 권장합니다.
                    <br/>영구 삭제하려면 이름을 정확히 입력하세요.
                  </div>
                  <input
                    style={inputStyle}
                    placeholder={deleteModal.name}
                    value={deleteConfirmName}
                    onChange={(e) => setDeleteConfirmName(e.target.value)}
                  />
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 20 }}>
                <button style={btnGhost} onClick={() => setDeleteModal(null)} disabled={deleteLoading}>취소</button>
                {deleteModal.hasSettlement && (
                  <button
                    style={{ ...btnPrimary, background: '#4A7DB5' }}
                    onClick={() => handleArchive(deleteModal.type, deleteModal.id)}
                    disabled={deleteLoading}
                  >보관 처리</button>
                )}
                <button
                  style={{
                    ...btnPrimary,
                    background: '#D9534F',
                    opacity: (deleteModal.hasSettlement && deleteConfirmName !== deleteModal.name) || deleteLoading ? 0.4 : 1,
                    cursor: (deleteModal.hasSettlement && deleteConfirmName !== deleteModal.name) || deleteLoading ? 'not-allowed' : 'pointer',
                  }}
                  disabled={(deleteModal.hasSettlement && deleteConfirmName !== deleteModal.name) || deleteLoading}
                  onClick={handleDelete}
                >
                  {deleteLoading ? '삭제 중...' : '영구 삭제'}
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Memo popover */}
        {memoTarget && (
          <div style={modalOverlay} onMouseDown={(e) => { mouseDownRef.current = e.target; }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) setMemoTarget(null); }}>
            <div style={{ ...modalContent, width: 360, padding: '16px 20px' }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>메모</h3>
              <textarea
                style={{ ...inputStyle, minHeight: 80, fontSize: 13 }}
                value={memoText}
                onChange={(e) => setMemoText(e.target.value)}
                placeholder="메모를 입력하세요"
                autoFocus
              />
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                <button style={btnGhost} onClick={() => setMemoTarget(null)}>취소</button>
                <button style={btnPrimary} onClick={saveMemo}>저장</button>
              </div>
            </div>
          </div>
        )}
        {/* Hover style for memo icon */}
        <style>{`
          tr:hover .memo-icon-hover { opacity: 1 !important; }
        `}</style>
        {/* Progress Slide Panel */}
        {progressPanel && (() => {
          const pp = progressPanel.participant;
          const panelTitle = progressPanel.type === 'consent' ? '동의서 상세'
            : progressPanel.type === 'upload' ? '업로드 상세' : '정산 상세';
          const rowStyle: React.CSSProperties = { display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${colors.borderLight}` };
          const rlabel: React.CSSProperties = { color: colors.textInfo, fontSize: 13 };
          const rvalue: React.CSSProperties = { color: colors.textPrimary, fontSize: 13, fontWeight: 500, textAlign: 'right' };

          return (
            <Drawer
              open={true}
              onClose={() => setProgressPanel(null)}
              title={panelTitle}
              sub={`${pp.name || pp.display_name || '(채널명 미입력)'}${pp.handle ? ` @${pp.handle}` : ''}`}
            >
                {progressPanel.type === 'consent' && (
                  <div>
                    <div style={rowStyle}><span style={rlabel}>동의 상태</span><span style={rvalue}>{pp.consent_status === 'agreed' ? '동의 완료' : pp.consent_status === 'sent' ? '발송됨' : '미발송'}</span></div>
                    {pp.consent_agreed_at && <div style={rowStyle}><span style={rlabel}>동의 일시</span><span style={rvalue}>{new Date(pp.consent_agreed_at).toLocaleString('ko-KR')}</span></div>}
                    {pp.consent_ip && <div style={rowStyle}><span style={rlabel}>동의 IP</span><span style={rvalue}>{pp.consent_ip}</span></div>}
                    <div style={rowStyle}><span style={rlabel}>채널</span><span style={rvalue}>{pp.channel ? CHANNEL_LABELS[pp.channel] : '-'}</span></div>
                    <div style={rowStyle}><span style={rlabel}>고료</span><span style={rvalue}>{(pp.fee || 0) > 0 ? fmtKRW(pp.fee) : '무가'}</span></div>
                    {pp.secondary_use && <div style={rowStyle}><span style={rlabel}>2차 활용</span><span style={rvalue}>동의 ({pp.secondary_use_period || '-'})</span></div>}
                    {pp.planned_upload_date && <div style={rowStyle}><span style={rlabel}>업로드 예정일</span><span style={rvalue}>{pp.planned_upload_date}</span></div>}
                    {pp.phone && <div style={rowStyle}><span style={rlabel}>연락처</span><span style={rvalue}>{pp.phone}</span></div>}
                    {(pp.delivery_name || pp.delivery_address) && (
                      <div style={{ marginTop: 16, padding: 12, background: colors.grayBadgeBg, borderRadius: radii.button, fontSize: 13 }}>
                        <div style={{ fontWeight: 600, marginBottom: 6, color: colors.textSecondary }}>배송 정보</div>
                        {pp.delivery_name && <div>수령인: {pp.delivery_name}</div>}
                        {pp.delivery_phone && <div>연락처: {pp.delivery_phone}</div>}
                        {(pp.delivery_address || pp.delivery_address_base) && <div>주소: {pp.delivery_address || [pp.delivery_postal_code, pp.delivery_address_base, pp.delivery_address_detail].filter(Boolean).join(' ')}</div>}
                      </div>
                    )}
                  </div>
                )}

                {progressPanel.type === 'upload' && (
                  <div>
                    <div style={rowStyle}><span style={rlabel}>업로드 상태</span><span style={rvalue}>{pp.published_url ? '완료' : '미완료'}</span></div>
                    {pp.published_url && <div style={rowStyle}><span style={rlabel}>콘텐츠 URL</span><span style={{ ...rvalue, maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' }}><a href={pp.published_url} target="_blank" rel="noopener noreferrer" style={{ color: colors.accent }}>{pp.published_url}</a></span></div>}
                    {pp.planned_upload_date && <div style={rowStyle}><span style={rlabel}>업로드 예정일</span><span style={rvalue}>{pp.planned_upload_date}</span></div>}
                    {pp.post_type && <div style={rowStyle}><span style={rlabel}>콘텐츠 형식</span><span style={rvalue}>{pp.post_type} {pp.post_count ?? 1}건</span></div>}
                    <div style={rowStyle}><span style={rlabel}>채널</span><span style={rvalue}>{pp.channel ? CHANNEL_LABELS[pp.channel] : '-'}</span></div>
                  </div>
                )}

                {progressPanel.type === 'payment' && (() => {
                  const sd = getSettlementDisplayStatus(pp.settlement_status, !!pp.published_url);
                  const sDotMap3: Record<string, string> = {
                    paid: DOT.green,
                    payment_waiting: DOT.blue,
                    payment_requested: DOT.blue,
                    docs_submitted: DOT.teal,
                    docs_requested: DOT.orange,
                    expired: DOT.orange,
                  };
                  const dc3 = sDotMap3[pp.settlement_status || ''] || DOT.gray;
                  return (
                    <div>
                      <div style={rowStyle}><span style={rlabel}>정산 상태</span><span style={dotWrap}><span style={dot(dc3)} /><span style={dotTxt}>{sd.label}</span></span></div>
                      <div style={rowStyle}><span style={rlabel}>고료 (세전)</span><span style={rvalue}>{fmtKRW(pp.fee)}</span></div>
                      <div style={rowStyle}><span style={rlabel}>정산 정보</span><span style={rvalue}>{pp.settlement_status === 'docs_submitted' ? '회수 완료' : pp.settlement_status === 'docs_requested' ? '발송됨' : '미발송'}</span></div>
                      {pp.planned_payment_date && (() => {
                        const dd = daysBetween(null, pp.planned_payment_date);
                        const dds = getDDayStyle(dd);
                        return <div style={rowStyle}><span style={rlabel}>지급 예정일</span><span style={rvalue}>{pp.planned_payment_date} <span style={{ fontSize: 11, color: dds.color, fontWeight: dds.weight }}>{formatDDay(dd)}</span></span></div>;
                      })()}
                      {pp.settlement_token && pp.settlement_status === 'docs_requested' && (
                        <div style={{ marginTop: 12 }}>
                          <Btn size="sm" onClick={() => { copyToClipboard(getLinkUrl(pp.settlement_token!, 'settlement')); }}>정산 링크 복사</Btn>
                        </div>
                      )}
                    </div>
                  );
                })()}
            </Drawer>
          );
        })()}
        {/* Copy toast */}
        {copyToast && <Toast message="복사됨" />}

        {/* Manage toast with undo */}
        {manageToast && (
          <Toast
            message={manageToast.message}
            action={manageToast.undoAction ? { label: '실행 취소', onClick: () => { manageToast.undoAction!(); setManageToast(null); } } : undefined}
          />
        )}

        {/* Undo step confirmation modal */}
        {undoConfirmModal && (
          <div style={modalOverlay} onMouseDown={(e) => { mouseDownRef.current = e.target; }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) { setUndoConfirmModal(null); } }}>
            <div style={{ ...modalContent, width: 400 }}>
              <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 12 }}>
                {undoConfirmModal.stepLabel} 수령 기록을 취소하시겠습니까?
              </h2>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
                저장된 링크도 함께 삭제됩니다
              </p>
              {undoConfirmError && (
                <div style={{ padding: '8px 12px', background: '#FEF2F2', color: '#B03F3B', borderRadius: 6, fontSize: 13, marginBottom: 12 }}>
                  {undoConfirmError}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button style={btnGhost} onClick={() => setUndoConfirmModal(null)} disabled={undoConfirmLoading}>취소</button>
                <button
                  style={{ ...btnPrimary, background: '#B03F3B' }}
                  onClick={handleUndoStepConfirm}
                  disabled={undoConfirmLoading}
                >
                  {undoConfirmLoading ? '처리 중...' : '확인'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Edit step modal (receive modal for edit/create) */}
        {editStepModal && (
          <div style={modalOverlay} onMouseDown={(e) => { mouseDownRef.current = e.target; }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) { setEditStepModal(null); } }}>
            <div style={{ ...modalContent, width: 480 }}>
              <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16 }}>
                {editStepModal.stepLabel} {editStepModal.link || editStepModal.fileUrl || editStepModal.noLink ? '수정' : '수령'}
              </h2>

              {/* File upload for edit (가편집본) step */}
              {editStepModal.step === 'edit' && (
                <div style={{ marginBottom: 12 }}>
                  <label style={{ fontSize: 13, fontWeight: 500, marginBottom: 4, display: 'block', color: 'var(--text-secondary)' }}>
                    파일 업로드 (MOV/MP4)
                  </label>
                  {editStepModal.fileUrl ? (
                    <div style={{ padding: '10px 12px', background: '#F2F4F7', borderRadius: 8, fontSize: 13, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span>{editStepModal.originalFilename} ({formatFileSize(editStepModal.fileSize)})</span>
                      <button
                        onClick={() => setEditStepModal({ ...editStepModal, fileUrl: '', originalFilename: '', mimeType: '', fileSize: 0, noLink: false })}
                        style={{ fontSize: 11, padding: '2px 8px', border: '1px solid var(--border)', borderRadius: 4, background: '#fff', color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'var(--font)' }}
                      >삭제</button>
                    </div>
                  ) : (
                    <div
                      onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const file = e.dataTransfer.files[0];
                        if (file) handleEditStepFileUpload(file);
                      }}
                      onClick={() => fileInputRef.current?.click()}
                      style={{ padding: '20px 16px', border: '2px dashed var(--border)', borderRadius: 8, textAlign: 'center', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 13 }}
                    >
                      {editStepUploading ? '업로드 중...' : '파일을 드래그하거나 클릭해서 업로드 (최대 100MB)'}
                    </div>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".mov,.mp4,video/*"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleEditStepFileUpload(file);
                      e.target.value = '';
                    }}
                  />
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                    또는 링크로 제출할 수 있습니다
                  </div>
                </div>
              )}

              {/* Link URL - shown for draft/upload, or edit when no file */}
              {(editStepModal.step !== 'edit' || !editStepModal.fileUrl) && (
                <div style={{ marginBottom: 12 }}>
                  <label style={{ fontSize: 13, fontWeight: 500, marginBottom: 4, display: 'block', color: 'var(--text-secondary)' }}>
                    {editStepModal.step === 'upload' ? '콘텐츠 URL' : '링크 URL'} {!editStepModal.noLink && !editStepModal.fileUrl && <span style={{ color: '#B03F3B' }}>*</span>}
                  </label>
                  <input
                    type="url"
                    placeholder="https://"
                    value={editStepModal.link}
                    onChange={(e) => setEditStepModal({ ...editStepModal, link: e.target.value })}
                    disabled={editStepModal.noLink && !editStepModal.fileUrl}
                    style={{ width: '100%', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, fontSize: 13, fontFamily: 'var(--font)', boxSizing: 'border-box', background: editStepModal.noLink && !editStepModal.fileUrl ? '#F2F4F7' : '#fff' }}
                  />
                </div>
              )}

              {/* Content type for upload (최종 업로드) step */}
              {editStepModal.step === 'upload' && (
                <div style={{ marginBottom: 12 }}>
                  <label style={{ fontSize: 13, fontWeight: 500, marginBottom: 4, display: 'block', color: 'var(--text-secondary)' }}>
                    콘텐츠 유형 <span style={{ color: '#B03F3B' }}>*</span>
                  </label>
                  <select
                    value={editStepModal.contentType}
                    onChange={(e) => setEditStepModal({ ...editStepModal, contentType: e.target.value })}
                    style={{ width: '100%', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, fontSize: 13, fontFamily: 'var(--font)', boxSizing: 'border-box', background: '#fff' }}
                  >
                    <option value="">선택하세요</option>
                    {Object.entries(FINAL_CONTENT_TYPES).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Received date */}
              <div style={{ marginBottom: 12 }}>
                <label style={{ fontSize: 13, fontWeight: 500, marginBottom: 4, display: 'block', color: 'var(--text-secondary)' }}>
                  {editStepModal.step === 'upload' ? '확인일' : '수령일'}
                </label>
                <input
                  type="date"
                  value={editStepModal.receivedDate}
                  onChange={(e) => setEditStepModal({ ...editStepModal, receivedDate: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, fontSize: 13, fontFamily: 'var(--font)', boxSizing: 'border-box' }}
                />
              </div>

              {/* Memo */}
              <div style={{ marginBottom: 12 }}>
                <label style={{ fontSize: 13, fontWeight: 500, marginBottom: 4, display: 'block', color: 'var(--text-secondary)' }}>메모</label>
                <input
                  type="text"
                  placeholder="선택 사항"
                  value={editStepModal.memo}
                  onChange={(e) => setEditStepModal({ ...editStepModal, memo: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, fontSize: 13, fontFamily: 'var(--font)', boxSizing: 'border-box' }}
                />
              </div>


              {/* No-link checkbox (only for draft/edit, not upload) */}
              {editStepModal.step !== 'upload' && !editStepModal.fileUrl && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 16 }}>
                  <input
                    type="checkbox"
                    checked={editStepModal.noLink}
                    onChange={(e) => setEditStepModal({ ...editStepModal, noLink: e.target.checked, link: e.target.checked ? '' : editStepModal.link })}
                    style={{ width: 14, height: 14 }}
                  />
                  링크 없이 확인함
                </label>
              )}

              {/* Error */}
              {editStepError && (
                <div style={{ padding: '8px 12px', background: '#FEF2F2', color: '#B03F3B', borderRadius: 6, fontSize: 13, marginBottom: 12 }}>
                  {editStepError}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button style={btnGhost} onClick={() => setEditStepModal(null)} disabled={editStepSaving || editStepUploading}>취소</button>
                <button style={btnPrimary} onClick={handleEditStepSave} disabled={editStepSaving || editStepUploading}>
                  {editStepSaving ? '저장 중...' : '저장'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Reset confirmation modal */}
        {resetModal && (
          <div style={modalOverlay} onMouseDown={(e) => { mouseDownRef.current = e.target; }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownRef.current === e.currentTarget) { setResetModal(null); } }}>
            <div style={{ ...modalContent, width: 440 }}>
              <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>
                {resetModal.type === 'participant' ? '모든 진행 기록 초기화' : '모든 참여자 진행 초기화'}
              </h2>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 4 }}>
                {resetModal.type === 'participant'
                  ? '이 참여자의 기획안·가편집본·업로드 기록이 모두 삭제됩니다.'
                  : '이 캠페인의 모든 참여자 기획안·가편집본·업로드 기록이 삭제됩니다.'}
              </p>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
                동의서·정산 정보·일정은 유지됩니다.
              </p>
              <div style={{ marginBottom: 16 }}>
                <label style={{ fontSize: 13, fontWeight: 500, marginBottom: 4, display: 'block', color: 'var(--text-secondary)' }}>
                  확인을 위해 <strong>{resetModal.confirmName}</strong>을(를) 입력하세요
                </label>
                <input
                  type="text"
                  placeholder={resetModal.confirmName}
                  value={resetConfirmInput}
                  onChange={(e) => setResetConfirmInput(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: 8, fontSize: 13, fontFamily: 'var(--font)', boxSizing: 'border-box' }}
                />
              </div>
              {resetError && (
                <div style={{ padding: '8px 12px', background: '#FEF2F2', color: '#B03F3B', borderRadius: 6, fontSize: 13, marginBottom: 12 }}>
                  {resetError}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button style={btnGhost} onClick={() => { setResetModal(null); setResetConfirmInput(''); }} disabled={resetLoading}>취소</button>
                <button
                  style={{ ...btnPrimary, background: '#B03F3B', opacity: resetConfirmInput !== resetModal.confirmName ? 0.4 : 1 }}
                  onClick={handleResetConfirm}
                  disabled={resetLoading || resetConfirmInput !== resetModal.confirmName}
                >
                  {resetLoading ? '처리 중...' : '초기화'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
