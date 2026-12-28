import { moment } from 'obsidian';
import type { DateParts } from './types';

export const pad2 = (n: number): string => (n < 10 ? '0' : '') + n;
export const dayKey = (d: Date): string => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());

// Calendar arithmetic uses civil dates, not elapsed 24-hour intervals (DST safe).
export function addCalendarDays(date: Date, count: number): Date {
  const d = new Date(date.getTime());
  d.setDate(d.getDate() + count);
  return d;
}

export function dateFromDayKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(0);
  date.setFullYear(y!, m! - 1, d!);
  date.setHours(12, 0, 0, 0);
  return date;
}

// ISO 8601: Monday–Sunday; week 1 contains January 4.
// Compute the week-year using UTC arithmetic on the local civil date.
export function isoWeek(date: Date): { year: number; number: number } {
  const thursday = new Date(0);
  thursday.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
  thursday.setUTCHours(0, 0, 0, 0);
  thursday.setUTCDate(thursday.getUTCDate() + 3 - (thursday.getUTCDay() + 6) % 7);
  const year = thursday.getUTCFullYear();
  const jan1 = new Date(0);
  jan1.setUTCFullYear(year, 0, 1);
  return { year, number: Math.floor((thursday.getTime() - jan1.getTime()) / 604800000) + 1 };
}

export function monthGridWeeks(year: number, month: number): Date[][] {
  const first = new Date(year, month - 1, 1, 12);
  const last = new Date(year, month, 0, 12);
  const start = addCalendarDays(first, -((first.getDay() + 6) % 7));
  const weeks: Date[][] = [];
  for (let d = start; d <= last; d = addCalendarDays(d, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addCalendarDays(d, i)));
  }
  return weeks;
}

export function dayInWeek(day: string, monday: string): boolean {
  return day >= monday && day <= dayKey(addCalendarDays(dateFromDayKey(monday), 6));
}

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
  const date = new Date(0);
  date.setFullYear(y, m - 1, d ?? 1);
  date.setHours(h ?? 0, mi ?? 0, 0, 0);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== (d ?? 1)) return null;
  return { y, m, d: d ?? null, hasTime: h !== null, ts: date.getTime() };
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
