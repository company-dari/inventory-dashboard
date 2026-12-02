'use client';

import React, { useState } from 'react';
import { formatNumber } from '@/lib/helpers';
import type { OptionRow } from '../types';

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

const PRODUCT_FILTERS = ['전체', '클렌징밤', '클렌징폼', '세럼'] as const;
const PRODUCT_ORDER = ['클렌징밤', '클렌징폼', '세럼'];

/* ------------------------------------------------------------------ */
/*  Sort helper                                                        */
/* ------------------------------------------------------------------ */

function optionSortKey(option: string): number {
  if (option === '단품') return 0;
  const m = option.match(/(\d+)개/);
  return m ? parseInt(m[1]) : 99;
}

/* ------------------------------------------------------------------ */
/*  RG / 3PL status                                                    */
/* ------------------------------------------------------------------ */

function rgStatus(row: OptionRow): { text: string; dot: string; color: string } {
  if (row.unitStock === 0 || row.daysLeft30 === 0) return { text: '긴급', dot: '#E58AA8', color: '#D95F8D' };
  if (row.daysLeft30 !== null && row.daysLeft30 <= 30) return { text: '주의', dot: '#8FAEE0', color: '#7A9FD4' };
  return { text: '안정', dot: '#C9D0D8', color: '#8A94A6' };
}

function plStatus(row: OptionRow): { text: string; dot: string; color: string } {
  const rgNeedsStock = row.unitStock === 0 || row.daysLeft30 === 0
    || (row.daysLeft30 !== null && row.daysLeft30 <= 30);
  if (rgNeedsStock && row.ezDomesticStock > 0) return { text: '이관', dot: '#4FB477', color: '#4FB477' };
  if (row.ezDomesticStock < row.sales30d && row.sales30d > 0) return { text: '부족', dot: '#E58AA8', color: '#D95F8D' };
  return { text: '안정', dot: '#C9D0D8', color: '#8A94A6' };
}

/* ------------------------------------------------------------------ */
/*  Row background                                                     */
/* ------------------------------------------------------------------ */

function rgRowBg(row: OptionRow): string | undefined {
  if (row.unitStock === 0 || row.daysLeft30 === 0) return 'rgba(229,138,168,0.04)';
  if (row.daysLeft30 !== null && row.daysLeft30 <= 30) return 'rgba(143,174,224,0.04)';
  return undefined;
}

/* ------------------------------------------------------------------ */
/*  Shared styles                                                      */
/* ------------------------------------------------------------------ */

const cardStyle: React.CSSProperties = {
  background: '#FFFFFF',
  border: '1px solid #E1E5EA',
  borderRadius: 12,
  overflow: 'hidden',
};

const cardGrid = 'minmax(118px, 1fr) 76px 96px 78px';

const cellBase: React.CSSProperties = {
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
  fontSize: 14, lineHeight: '20px', fontWeight: 400,
};

const colHeader: React.CSSProperties = {
  fontSize: 13, fontWeight: 500, color: '#8A94A6', textAlign: 'center',
};

/* ------------------------------------------------------------------ */
/*  Badge                                                              */
/* ------------------------------------------------------------------ */

function Badge({ text, dot, color }: { text: string; dot: string; color: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
      <span style={{ width: 6, height: 6, borderRadius: '50%', background: dot, flexShrink: 0 }} />
      <span style={{ fontSize: 13, color, fontWeight: 400 }}>{text}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  SummaryChip                                                        */
/* ------------------------------------------------------------------ */

function SummaryChip({ label, value }: { label: string; value: number }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 6,
      height: 36, padding: '0 12px',
      background: '#F4F6F8', border: '1px solid #E6E9EE', borderRadius: 8,
      fontSize: 13, color: '#8A94A6', fontWeight: 500,
    }}>
      <span>{label}</span>
      <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600, fontSize: 15, color: '#111827' }}>
        {formatNumber(value)}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  InventoryTable                                                     */
/* ------------------------------------------------------------------ */

interface InventoryTableProps {
  rows: OptionRow[];
  onInboundClick?: (product: string, qty: number) => void;
  onOrderClick?: () => void;
}

export function InventoryTable({ rows, onInboundClick, onOrderClick }: InventoryTableProps) {
  const [filter, setFilter] = useState<string>('전체');

  const filtered = filter === '전체' ? rows : rows.filter(r => r.product === filter);
  const sorted = [...filtered].sort((a, b) => {
    const pa = PRODUCT_ORDER.indexOf(a.product);
    const pb = PRODUCT_ORDER.indexOf(b.product);
    if (pa !== pb) return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb);
    return optionSortKey(a.option) - optionSortKey(b.option);
  });

  const showProduct = filter === '전체';

  /* Totals */
  const rgTotal = sorted.reduce((s, r) => s + r.unitStock, 0);
  const plSeen = new Set<string>();
  let plTotal = 0;
  for (const r of sorted) {
    if (!plSeen.has(r.product)) { plSeen.add(r.product); plTotal += r.ezDomesticStock; }
  }

  /* Transferable count */
  const transferableCount = sorted.filter(r => r.transferable).length;

  /* Judgment summary */
  const criticalRow = sorted.find(r => r.unitStock === 0 || r.daysLeft30 === 0);
  const warningRow = sorted.find(r => r.daysLeft30 !== null && r.daysLeft30 <= 30 && r.unitStock > 0);
  const summaryRow = criticalRow ?? warningRow;

  let summaryText = '';
  let summaryBtnLabel = '';
  let summaryBtnAction: 'inbound' | 'order' | null = null;

  if (summaryRow) {
    const prefix = showProduct
      ? `${summaryRow.product} ${summaryRow.option}`
      : summaryRow.option;

    if (summaryRow.unitStock === 0 || summaryRow.daysLeft30 === 0) {
      if (summaryRow.transferable) {
        summaryText = `${prefix} RG ${formatNumber(summaryRow.unitStock)}개, 3PL ${formatNumber(summaryRow.ezDomesticStock)}개 → 이관 필요`;
        summaryBtnLabel = '이관 요청 보기';
        summaryBtnAction = 'inbound';
      } else {
        summaryText = `${prefix} RG ${formatNumber(summaryRow.unitStock)}개 → 발주 필요`;
        summaryBtnLabel = '발주 등록';
        summaryBtnAction = 'order';
      }
    } else {
      if (summaryRow.transferable) {
        summaryText = `${prefix} RG 소진 ${summaryRow.daysLeft30}일, 3PL ${formatNumber(summaryRow.ezDomesticStock)}개 → 이관 준비 필요`;
        summaryBtnLabel = '이관 요청 보기';
        summaryBtnAction = 'inbound';
      } else {
        summaryText = `${prefix} RG 소진 ${summaryRow.daysLeft30}일 → 발주 검토 필요`;
        summaryBtnLabel = '발주 검토';
        summaryBtnAction = 'order';
      }
    }
  }

  if (!summaryText && transferableCount > 0) {
    summaryText = `3PL 이관 가능 품목 ${transferableCount}건`;
    summaryBtnLabel = '이관 요청 보기';
    summaryBtnAction = 'inbound';
  }

  return (
    <div>
      {/* ── Section header: title + product toggle ── */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        marginBottom: 16,
      }}>
        <span style={{ fontSize: 16, fontWeight: 600, color: '#111827' }}>재고 현황</span>
        <div style={{
          display: 'inline-flex', border: '1px solid #E1E5EA', borderRadius: 8, overflow: 'hidden',
        }}>
          {PRODUCT_FILTERS.map((p, idx) => (
            <button
              key={p}
              onClick={() => setFilter(p)}
              style={{
                height: 32, padding: '0 14px', fontSize: 13, fontWeight: 500,
                background: filter === p ? '#1F2937' : '#fff',
                color: filter === p ? '#fff' : '#6B7280',
                border: 'none', cursor: 'pointer',
                borderLeft: idx > 0 ? '1px solid #E1E5EA' : 'none',
              }}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* ── Two independent cards side by side ── */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))',
        gap: 16,
      }}>

        {/* ─── Card 1: RG 재고 ─── */}
        <div style={cardStyle}>
          {/* Card header */}
          <div style={{
            padding: '16px 20px',
            borderBottom: '1px solid #E1E5EA',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          }}>
            <div>
              <span style={{ fontSize: 15, fontWeight: 600, color: '#111827' }}>RG 재고</span>
              <span style={{ fontSize: 13, color: '#8A94A6', marginLeft: 8 }}>로켓그로스, 예상 소진 기준</span>
            </div>
            <SummaryChip label="합계" value={rgTotal} />
          </div>

          {/* Column headers */}
          <div style={{
            display: 'grid', gridTemplateColumns: cardGrid,
            padding: '0 20px', alignItems: 'center', height: 42,
            borderBottom: '1px solid #EEF1F4',
          }}>
            <div style={{ ...colHeader, textAlign: 'left' }}>옵션</div>
            <div style={colHeader}>재고</div>
            <div style={colHeader}>예상 소진</div>
            <div style={colHeader}>상태</div>
          </div>

          {/* Data rows */}
          {sorted.length === 0 && (
            <div style={{ padding: '32px 20px', textAlign: 'center', fontSize: 14, color: '#C9D0D8' }}>
              해당 제품이 없습니다
            </div>
          )}
          {sorted.map((row, i) => {
            const rg = rgStatus(row);
            const depText = row.daysLeft30 !== null ? `${row.daysLeft30}일` : '—';
            const depColor = row.daysLeft30 !== null
              ? (row.daysLeft30 <= 14 ? '#D95F8D' : row.daysLeft30 <= 30 ? '#7A9FD4' : '#1F2937')
              : '#C9D0D8';
            const optionLabel = showProduct ? `${row.product} ${row.option}` : row.option;
            const isNewProduct = showProduct && i > 0 && sorted[i - 1].product !== row.product;

            return (
              <div
                key={`rg-${row.product}-${row.option}`}
                style={{
                  display: 'grid', gridTemplateColumns: cardGrid,
                  padding: '0 20px', alignItems: 'center', height: 54,
                  borderTop: i > 0 ? `1px solid ${isNewProduct ? '#E1E5EA' : '#EEF1F4'}` : 'none',
                  background: rgRowBg(row),
                }}
              >
                <div style={{ ...cellBase, color: '#1F2937', fontWeight: 500 }}>{optionLabel}</div>
                <div style={{
                  ...cellBase, textAlign: 'center', fontVariantNumeric: 'tabular-nums', fontWeight: 500,
                  color: row.unitStock === 0 ? '#D95F8D' : '#111827',
                }}>
                  {formatNumber(row.unitStock)}
                </div>
                <div style={{
                  ...cellBase, textAlign: 'center', fontVariantNumeric: 'tabular-nums', fontWeight: 500,
                  color: depColor,
                }}>
                  {depText}
                </div>
                <div style={{ ...cellBase, textAlign: 'center' }}><Badge {...rg} /></div>
              </div>
            );
          })}
        </div>

        {/* ─── Card 2: 3PL 재고 ─── */}
        <div style={cardStyle}>
          {/* Card header */}
          <div style={{
            padding: '16px 20px',
            borderBottom: '1px solid #E1E5EA',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          }}>
            <div>
              <span style={{ fontSize: 15, fontWeight: 600, color: '#111827' }}>3PL 재고</span>
              <span style={{ fontSize: 13, color: '#8A94A6', marginLeft: 8 }}>국내 창고, 이관 가능 기준</span>
            </div>
            <SummaryChip label="합계" value={plTotal} />
          </div>

          {/* Column headers */}
          <div style={{
            display: 'grid', gridTemplateColumns: cardGrid,
            padding: '0 20px', alignItems: 'center', height: 42,
            borderBottom: '1px solid #EEF1F4',
          }}>
            <div style={{ ...colHeader, textAlign: 'left' }}>옵션</div>
            <div style={colHeader}>재고</div>
            <div style={colHeader}>이관 가능</div>
            <div style={colHeader}>상태</div>
          </div>

          {/* Data rows */}
          {sorted.length === 0 && (
            <div style={{ padding: '32px 20px', textAlign: 'center', fontSize: 14, color: '#C9D0D8' }}>
              해당 제품이 없습니다
            </div>
          )}
          {sorted.map((row, i) => {
            const pl = plStatus(row);
            const tl = row.transferable
              ? { text: '가능', color: '#4FB477' }
              : { text: '—', color: '#C9D0D8' };
            const optionLabel = showProduct ? `${row.product} ${row.option}` : row.option;
            const isNewProduct = showProduct && i > 0 && sorted[i - 1].product !== row.product;
            const bg = pl.text === '이관' ? 'rgba(79,180,119,0.04)' : undefined;

            return (
              <div
                key={`pl-${row.product}-${row.option}`}
                style={{
                  display: 'grid', gridTemplateColumns: cardGrid,
                  padding: '0 20px', alignItems: 'center', height: 54,
                  borderTop: i > 0 ? `1px solid ${isNewProduct ? '#E1E5EA' : '#EEF1F4'}` : 'none',
                  background: bg,
                }}
              >
                <div style={{ ...cellBase, color: '#1F2937', fontWeight: 500 }}>{optionLabel}</div>
                <div style={{
                  ...cellBase, textAlign: 'center', fontVariantNumeric: 'tabular-nums', fontWeight: 500,
                  color: '#111827',
                }}>
                  {formatNumber(row.ezDomesticStock)}
                </div>
                <div style={{ ...cellBase, textAlign: 'center', fontWeight: 500, color: tl.color }}>{tl.text}</div>
                <div style={{ ...cellBase, textAlign: 'center' }}><Badge {...pl} /></div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Judgment summary (separate card) ── */}
      {summaryText && (
        <div style={{
          ...cardStyle,
          marginTop: 16,
          padding: '14px 20px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
        }}>
          <span style={{ fontSize: 14, color: '#4B5563', lineHeight: '22px' }}>{summaryText}</span>
          {summaryBtnAction && (
            <button
              onClick={() => {
                if (summaryBtnAction === 'inbound' && onInboundClick && summaryRow) {
                  const qty = Math.max(0, Math.ceil(summaryRow.dailyAvg30 * 21) - summaryRow.unitStock);
                  onInboundClick(summaryRow.product, qty);
                } else if (onOrderClick) {
                  onOrderClick();
                }
              }}
              style={{
                height: 32, padding: '0 14px', fontSize: 13, fontWeight: 500,
                background: '#F4F6F8', color: '#374151', border: '1px solid #E1E5EA', borderRadius: 8,
                cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0,
              }}
            >
              {summaryBtnLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
