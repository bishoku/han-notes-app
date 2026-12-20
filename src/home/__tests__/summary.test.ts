import { describe, it, expect, vi } from 'vitest';
import { comparison, metrics, pickStart, summarize, week, shift, day, type Summary } from '../summary';
import type { IndexEntry } from '@/services/workspace/WorkspaceIndexService';
import type { Workspace } from '@/services/workspace/types';
import { reviewRows, weeklyText } from '../sources';

const sunday = new Date(2026, 11, 20, 16);
const monday = shift(sunday, 1);
const sample: IndexEntry[] = [
  {
    id: 'A',
    title: 'A',
    hash: '',
    size: 0,
    path: 'A.md',
    tags: [],
    stamp: +week(sunday).start,
    tasks: [
      { end_date: '2026-12-20', content: 'Today' },
      { end_date: '2026-12-21' },
      { end_date: '2026-12-19' },
      { end_date: '2026-12-19', completed: true },
      { content: 'Undated' },
    ].map((task, line_number) => ({
      note_id: 'A',
      content: 'Task',
      completed: false,
      assignees: [],
      tags: [],
      related_notes: [],
      raw_line: '',
      line_number,
      ...task,
    })),
    decisions: ['draft', 'accepted', 'approved', 'deferred'].map((status, line_number) => ({
      status,
      content: status,
      line_number,
      note_id: 'A',
      participants: [],
      approved_by: [],
      tags: [],
      related_notes: [],
      raw_line: '',
    })),
  },
];
describe('weekly snapshots', () => {
  it('keeps Sunday in the previous week and rolls due dates without reindexing', () => {
    const s = { id: 'default', ...summarize(sample, sunday) };
    expect(week(sunday).from).toBe('2026-12-14');
    expect(week(monday).from).toBe('2026-12-21');
    expect(metrics(s, sunday)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(metrics(s, monday)).toEqual([2, 1, 1, 0, 1, 1]);
    expect(metrics(s, shift(sunday, 70))).toBeNull();
    expect(metrics({ id: 'unknown' }, sunday)).toBeNull();
    expect(metrics({ id: 'empty', ...summarize([], sunday) }, sunday)).toEqual([0, 0, 0, 0, 0, 0]);
  });
  it('does not infer historical actions from current task status', () => {
    vi.useFakeTimers();
    vi.setSystemTime(sunday);
    const s: Summary = {
      id: 'a',
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      started: +sunday,
      events: {
        [+shift(sunday, -7)]: { closed: 2 },
        [+shift(sunday, -7) + 60000]: { closed: 4 },
        [+sunday]: { created: 1 },
      },
    };
    expect(comparison(s, sunday)?.previous).toBeNull();
    expect(comparison({ ...s, started: +shift(sunday, -15) }, sunday)?.previous?.closed).toBe(2);
    expect(comparison({ ...s, zone: 'unknown' }, sunday)).toBeNull();
    vi.useRealTimers();
  });
  it('renders Markdown only from the given scope', () => {
    const rows = reviewRows(sample, sunday);
    expect(rows.map((g) => g.length)).toEqual([1, 1, 1, 1, 1, 1, 0]);
    const md = weeklyText('Lab', rows, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'Next'], 'Review', sunday);
    expect(md).toContain('Today · [[A]]');
    expect(md).toContain(day(sunday));
    expect(md).toContain('## Next\nReview');
    expect(md).not.toContain('accepted');
  });
});
describe('initial routing', () => {
  const list = [{ id: 'a' }, { id: 'b' }] as Workspace[];
  const edited = { id: 'n', title: 'N', time: 1 };
  const cards = [{ id: 'a', recent: [{ id: 'k', title: 'K', time: 2 }], edited }];
  it('keeps zero, unknown and multiple workspaces on Home', () => {
    expect(pickStart([], null, cards, 'auto')).toBeUndefined();
    expect(pickStart(list, 'a', cards, 'auto')).toBeUndefined();
    expect(pickStart(list.slice(0, 1), 'a', [], 'auto')).toBeUndefined();
    expect(pickStart(list, 'b', cards, 'last')).toBeUndefined();
    expect(pickStart(list, 'a', cards, 'ws:missing')).toBeUndefined();
  });
  it('prefers the last edited note in the requested workspace', () => {
    expect(pickStart(list.slice(0, 1), 'a', cards, 'auto')).toEqual({ id: 'a', note: edited });
    expect(pickStart(list, 'b', cards, 'ws:a')).toEqual({ id: 'a', note: edited });
    expect(pickStart(list, 'a', cards, 'home')).toBeUndefined();
  });
});
