import { moment } from 'obsidian';
import type { DateParts } from './types';

export const pad2 = (n: number): string => (n < 10 ? '0' : '') + n;
export const dayKey = (d: Date): string => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());

// дата из свойства: 2026-12-12, 2026-12-12T14:30, 2026-12 (только месяц), [[2026-12-12]], 12.12.2026
export function parseDateProp(v: unknown): DateParts | null {
  if (Array.isArray(v)) v = v[0];
  if (v instanceof Date && !isNaN(v.getTime())) v = v.toISOString();
  if (typeof v === 'number' && v > 1e11) {
    const x = new Date(v);
    return { y: x.getFullYear(), m: x.getMonth() + 1, d: x.getDate(), hasTime: true, ts: v };
  }
  if (typeof v !== 'string') return null;
  const str = v.replace(/\|[^\]]*\]\]/, ']]');
  let y = 0, m = 0, d: number | null = null, h: number | null = null, mi: number | null = null;
  let r: RegExpMatchArray | null;
  if ((r = str.match(/(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?:[T ](\d{1,2}):(\d{2}))?/))) {
    y = +r[1]!; m = +r[2]!; if (r[3]) d = +r[3]; if (r[4]) { h = +r[4]; mi = +r[5]!; }
  } else if ((r = str.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ ,]+(\d{1,2}):(\d{2}))?/))) {
    y = +r[3]!; m = +r[2]!; d = +r[1]!; if (r[4]) { h = +r[4]; mi = +r[5]!; }
  } else return null;
  if (m < 1 || m > 12 || (d !== null && (d < 1 || d > 31)) || (h !== null && (h > 23 || (mi !== null && mi > 59)))) return null;
  return { y, m, d: d ?? null, hasTime: h !== null, ts: new Date(y, m - 1, d || 1, h || 0, mi || 0).getTime() };
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

// значок «календарь с карандашом» (в наборе Lucide у Obsidian такого нет) — в том же стиле, что и остальные
export function setCalendarPenIcon(el: HTMLElement): void {
  el.empty();
  const NS = 'http://www.w3.org/2000/svg';
  const svg = activeDocument.createElementNS(NS, 'svg');
  const attrs: Record<string, string> = {
    xmlns: NS, width: '24', height: '24', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    class: 'svg-icon lucide-calendar-pen',
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  for (const d of [
    'M10 21H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4',
    'M16 2v4', 'M8 2v4', 'M3 10h18',
    'M21.878 15.626a1 1 0 1 0-3.004-3.004l-5.01 5.012a2 2 0 0 0-.506.854l-.837 2.87a.5.5 0 0 0 .62.62l2.87-.837a2 2 0 0 0 .854-.506z',
  ]) {
    const path = activeDocument.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  el.appendChild(svg);
}

export const makeMoment = moment as unknown as (input: string, format: string, strict: boolean) => { isValid(): boolean; year(): number; month(): number; date(): number; valueOf(): number };
