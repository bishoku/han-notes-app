import type { IndexEntry } from '@/services/workspace/WorkspaceIndexService';
import type { Workspace } from '@/services/workspace/types';

export type Ref = { id: string; title: string; time: number; line?: number; hash?: string };
export type Counts = Record<string, number>;
export type Activity = 'created' | 'closed' | 'decided';
type Point = { number: number; column: number };
export type Position = {
  id: string;
  version: string;
  mode: 'raw' | 'preview';
  visible: boolean;
  cursorOffset: number;
  header: number;
  anchor: Point;
  head: Point;
  first: Point;
  offset: number;
  atStart: boolean;
};
export type Summary = {
  positions?: Position[];
  id: string;
  checked?: number;
  count?: number;
  due?: Counts;
  changed?: Counts;
  pending?: number;
  deferred?: number;
  undated?: number;
  older?: number;
  through?: string;
  since?: string;
  recent?: Ref[];
  edited?: Ref;
  favorites?: Ref[];
  pin?: boolean;
  group?: string;
  private?: boolean;
  events?: Record<string, Partial<Record<Activity, number>>>;
  started?: number;
  zone?: string;
  model?: string;
  backup?: number;
  backupFailed?: boolean;
  cleared?: number;
};
export function day(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
export function shift(d: Date, n: number) {
  const date = new Date(d);
  date.setDate(date.getDate() + n);
  return date;
}
export function week(d = new Date()) {
  const start = shift(d, -((d.getDay() + 6) % 7));
  start.setHours(0, 0, 0, 0);
  return { start, from: day(start), today: day(d), until: day(shift(start, 7)) };
}
export function metrics(s: Summary, d = new Date()) {
  const { from, today, until } = week(d);
  if (!s.checked || !s.through || s.through < until || !s.since || s.since > from) return null;
  let overdue = s.older ?? 0,
    left = 0,
    changed = 0;
  for (const [date, n] of Object.entries(s.due ?? {})) {
    if (date < today) overdue += n;
    else if (date < until) left += n;
  }
  for (const [date, n] of Object.entries(s.changed ?? {})) if (date >= from && date < until) changed += n;
  return [overdue, left, s.pending ?? 0, changed, s.undated ?? 0, s.deferred ?? 0];
}
export function summarize(entries: IndexEntry[], now = new Date()) {
  const { start } = week(now);
  const earliest = shift(start, -49),
    since = day(earliest),
    through = day(shift(start, 56));
  const due: Counts = {},
    changed: Counts = {};
  let pending = 0,
    older = 0,
    undated = 0,
    deferred = 0;
  for (const e of entries) {
    if (e.stamp >= +earliest && e.stamp <= +now) {
      const date = day(new Date(e.stamp));
      changed[date] = (changed[date] ?? 0) + 1;
    }
    for (const task of e.tasks ?? []) {
      if (task.completed) continue;
      const date = task.end_date?.slice(0, 10);
      if (!date || !/^\d{4}-\d\d-\d\d$/.test(date)) undated++;
      else if (date < since) older++;
      else if (date < through) due[date] = (due[date] ?? 0) + 1;
    }
    for (const item of e.decisions ?? []) {
      if (item.status === 'draft') pending++;
      if (item.status === 'deferred') deferred++;
    }
  }
  return {
    checked: +now,
    count: entries.length,
    due,
    changed,
    pending,
    older,
    undated,
    deferred,
    since,
    through,
  };
}
export function comparison(s: Summary, now = new Date()) {
  const { start } = week(now);
  const last = shift(start, -7),
    cutoff = shift(now, -7);
  const totals = (from: Date, to: Date) => {
    const out = { created: 0, closed: 0, decided: 0 };
    for (const [stamp, v] of Object.entries(s.events ?? {})) {
      if (+stamp >= +from && +stamp <= +to)
        for (const k of Object.keys(out) as Activity[]) out[k] += v[k] ?? 0;
    }
    return out;
  };
  if (!s.started || s.zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) return null;
  return {
    current: totals(start, now),
    previous: +last >= +shift(week().start, -49) && s.started <= +last ? totals(last, cutoff) : null,
    partial: s.started > +start,
  };
}
export function pickStart(list: Workspace[], last: string | null, summaries: Summary[], pref: string) {
  if (!list.length || pref === 'home' || (pref === 'auto' && list.length !== 1)) return;
  const id = pref.startsWith('ws:') ? pref.slice(3) : (last ?? list[0].id);
  if (!list.some((w) => w.id === id)) return;
  const s = summaries.find((r) => r.id === id);
  const note = s?.edited ?? s?.recent?.[0];
  if (pref.startsWith('ws:') || note) return { id, note };
}
