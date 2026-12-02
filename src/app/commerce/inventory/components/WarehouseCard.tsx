'use client';

import React from 'react';
import type { OptionRow } from '../types';

/* ------------------------------------------------------------------ */
/*  WarehouseCard — config-driven, array-rendered warehouse card        */
/* ------------------------------------------------------------------ */

export interface WarehouseColumn {
  key: string;
  label: string;
  align: 'left' | 'right';
  fr: number;
}

export interface WarehouseCardProps {
  title: string;
  swatch: string;
  columns: WarehouseColumn[];
  rows: OptionRow[];
  sortFn: (a: OptionRow, b: OptionRow) => number;
  renderCell: (row: OptionRow, colKey: string) => React.ReactNode;
  groupKey?: (row: OptionRow) => string;
  footerLabel: string;
  footerValue: string;
}

const cellBase: React.CSSProperties = {
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  padding: '0 8px',
  minWidth: 0,
};

export function WarehouseCard({
  title, swatch, columns, rows, sortFn, renderCell, groupKey, footerLabel, footerValue,
}: WarehouseCardProps) {
  const sorted = [...rows].sort(sortFn);
  const gridCols = columns.map(c => `minmax(0,${c.fr}fr)`).join(' ');

  // Build grouped rows if groupKey is provided
  const elements: React.ReactNode[] = [];
  if (sorted.length === 0) {
    elements.push(
      <div key="empty" style={{ padding: '14px 0', fontSize: 13, color: '#CDD2D8', textAlign: 'center' }}>
        데이터 없음
      </div>
    );
  } else {
    let lastGroup = '';
    sorted.forEach((row) => {
      const group = groupKey ? groupKey(row) : '';
      if (groupKey && group !== lastGroup) {
        elements.push(
          <div key={`g-${group}`} style={{
            padding: lastGroup === '' ? '6px 8px 3px' : '10px 8px 3px',
            fontSize: 12, fontWeight: 600, color: swatch,
          }}>
            {group}
          </div>
        );
        lastGroup = group;
      }
      elements.push(
        <div key={row.vendorItemId} style={{
          display: 'grid', gridTemplateColumns: gridCols,
          padding: '5px 0',
          borderBottom: '1px solid #F2F4F7',
          alignItems: 'center',
        }}>
          {columns.map(col => (
            <div key={col.key} style={{
              ...cellBase,
              fontSize: 13, color: col.key === 'option' ? '#565D64' : '#1A1D21',
              textAlign: col.align,
              paddingLeft: col.key === 'option' && groupKey ? 16 : 8,
            }}>
              {renderCell(row, col.key)}
            </div>
          ))}
        </div>
      );
    });
  }

  return (
    <div style={{
      flex: '1 1 0', minWidth: 0,
      border: '1px solid #CBD1D8', borderRadius: 12,
      background: '#fff', overflow: 'hidden',
      display: 'flex', flexDirection: 'column',
    }}>
      {/* Swatch bar */}
      <div style={{ height: 4, background: swatch, flexShrink: 0 }} />

      {/* Title */}
      <div style={{ padding: '14px 16px 8px', fontSize: 15, fontWeight: 600, color: '#1A1D21' }}>
        {title}
      </div>

      {/* Header */}
      <div style={{
        display: 'grid', gridTemplateColumns: gridCols,
        padding: '0 16px', marginBottom: 2,
      }}>
        {columns.map(col => (
          <span key={col.key} style={{
            ...cellBase,
            fontSize: 12, fontWeight: 500, color: '#9AA2AA',
            textAlign: col.align,
          }}>
            {col.label}
          </span>
        ))}
      </div>

      {/* Rows */}
      <div style={{ flex: 1, padding: '0 16px' }}>
        {elements}
      </div>

      {/* Footer */}
      <div style={{
        height: 38, flexShrink: 0,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '0 24px',
        borderTop: '1px solid #E4E8EC',
        fontSize: 13, fontWeight: 600, color: '#565D64',
      }}>
        <span>{footerLabel}</span>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{footerValue}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Helper: depletion color                                            */
/* ------------------------------------------------------------------ */

export function depletionColor(days: number | null): string {
  if (days === null) return '#CDD2D8';
  if (days <= 14) return '#E8A0B4';
  if (days <= 30) return '#8FAEE0';
  return '#565D64';
}

/* ------------------------------------------------------------------ */
/*  Helper: transfer availability                                      */
/* ------------------------------------------------------------------ */

export function transferLabel(ezStock: number, sales30d: number): { text: string; color: string } {
  if (ezStock === 0) return { text: '\u2014', color: '#CDD2D8' };
  if (ezStock >= sales30d) return { text: '가능', color: '#86C9A8' };
  return { text: '부족', color: '#E8A0B4' };
}
