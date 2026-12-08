import type { Moment, MomentKind, Streak } from '../types';
import { BURST_MIN, DAY_MS, HOUR_MS, MINUTE_MS, NIGHT_END_HOUR, SILENCE_MS } from './constants';
import type { MessageLog } from './log';
import { compareNames } from './util';

/** Sliding window for peak-hour / peak-day: [first message, first message + 60 min). */
export const PEAK_WINDOW_MS = 60 * MINUTE_MS;
/** longest-silence only when the gap is at least this long. */
export const MIN_SILENCE_MOMENT_MS = 24 * HOUR_MS;
/** full-house needs this many members in the chat and distinct senders that day. */
export const FULL_HOUSE_MIN = 3;
/** night-summit: consecutive 00:00-04:59 messages of the same night with gaps <= this. */
export const NIGHT_SESSION_GAP_MS = 30 * MINUTE_MS;
export const NIGHT_SUMMIT_MIN = 10;
export const MIN_ABSENCE_DAYS = 2;
export const MIN_MONOLOGUE = BURST_MIN;
export const MIN_STREAK_MOMENT_DAYS = 3;

export interface MomentContext {
  log: MessageLog;
  /** By member index (engine order). */
  memberIds: readonly string[];
  memberNames: readonly string[];
}

export interface Run {
  len: number;
  start: number; // global index
  end: number; // global index (inclusive)
}

function moment(kind: MomentKind, start: number, end: number, value: number, extra: number, memberIds: string[]): Moment {
  return { kind, start, end, value, extra, memberIds };
}

/** Senders of messages [from, to), by count desc then name; and how many distinct senders there were. */
function rankSenders(ctx: MomentContext, from: number, to: number, limit: number): { ids: string[]; distinct: number } {
  const counts = new Map<number, number>();
  for (let i = from; i < to; i++) {
    const s = ctx.log.sender[i]!;
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const ranked = [...counts].sort(
    (a, b) => b[1] - a[1] || compareNames(ctx.memberNames[a[0]]!, ctx.memberNames[b[0]]!),
  );
  return { ids: ranked.slice(0, limit).map(([s]) => ctx.memberIds[s]!), distinct: counts.size };
}

/** Busiest [t, t + 60 min) window starting at a message in [from, to). Ties -> earliest. Two pointers, O(to - from). */
export function busiestWindow(ts: ArrayLike<number>, from: number, to: number): { first: number; last: number; count: number } {
  let best = { first: from, last: from, count: 0 };
  let j = from;
  for (let i = from; i < to; i++) {
    if (j < i) j = i;
    const limit = ts[i]! + PEAK_WINDOW_MS;
    while (j < to && ts[j]! < limit) j++;
    const count = j - i;
    if (count > best.count) best = { first: i, last: j - 1, count };
  }
  return best;
}

/** Longest same-sender run per member index (same break rules as bursts: sender change or >= 6h silence). Ties -> earliest. */
export function longestRuns(log: MessageLog, members: number): (Run | null)[] {
  const best: (Run | null)[] = new Array<Run | null>(members).fill(null);
  let start = 0;
  for (let i = 1; i <= log.n; i++) {
    const breaks = i === log.n || log.sender[i] !== log.sender[i - 1] || log.ts[i]! - log.ts[i - 1]! >= SILENCE_MS;
    if (!breaks) continue;
    const s = log.sender[start]!;
    const len = i - start;
    const cur = best[s];
    if (log.n > 0 && (!cur || len > cur.len)) best[s] = { len, start, end: i - 1 };
    start = i;
  }
  return best;
}

/** Group moments in GROUP_MOMENT_KINDS order; kinds that don't apply are omitted. */
export function groupMoments(ctx: MomentContext): Moment[] {
  const { log } = ctx;
  const n = log.n;
  const out: Moment[] = [];
  if (n === 0) return out;
  const ts = log.ts;

  // peak-hour
  const win = busiestWindow(ts, 0, n);
  const winSenders = rankSenders(ctx, win.first, win.last + 1, 2);
  out.push(moment('peak-hour', ts[win.first]!, ts[win.last]!, win.count, winSenders.distinct, winSenders.ids));

  // per-day scan: peak-day (most messages) and full-house (most distinct senders); ties -> earliest
  const seenOnDay = new Int32Array(ctx.memberIds.length).fill(-1);
  let peak = { from: 0, to: 0 };
  let house = { from: 0, to: 0, senders: 0 };
  for (let a = 0; a < n; ) {
    const d = log.day[a]!;
    let b = a;
    let distinct = 0;
    while (b < n && log.day[b] === d) {
      const s = log.sender[b]!;
      if (seenOnDay[s] !== d) {
        seenOnDay[s] = d;
        distinct++;
      }
      b++;
    }
    if (b - a > peak.to - peak.from) peak = { from: a, to: b };
    if (distinct > house.senders) house = { from: a, to: b, senders: distinct };
    a = b;
  }
  const dayWin = busiestWindow(ts, peak.from, peak.to);
  const daySenders = rankSenders(ctx, peak.from, peak.to, 2);
  out.push(moment('peak-day', ts[dayWin.first]!, ts[dayWin.first]!, peak.to - peak.from, daySenders.distinct, daySenders.ids));

  // longest-silence (>= 24h)
  let gapAt = -1;
  let gap = 0;
  for (let i = 1; i < n; i++) {
    const g = ts[i]! - ts[i - 1]!;
    if (g > gap) {
      gap = g;
      gapAt = i;
    }
  }
  if (gapAt > 0 && gap >= MIN_SILENCE_MOMENT_MS) {
    out.push(
      moment('longest-silence', ts[gapAt - 1]!, ts[gapAt]!, Math.round(gap / HOUR_MS), 0, [
        ctx.memberIds[log.sender[gapAt]!]!,
      ]),
    );
  }

  // full-house
  if (ctx.memberIds.length >= FULL_HOUSE_MIN && house.senders >= FULL_HOUSE_MIN) {
    const all = rankSenders(ctx, house.from, house.to, Number.POSITIVE_INFINITY);
    out.push(moment('full-house', ts[house.from]!, ts[house.from]!, house.senders, house.to - house.from, all.ids));
  }

  // night-summit: largest session of 00:00-04:59 messages on the same night, gaps <= 30 min
  let summit = { from: 0, to: 0 };
  let sFrom = -1;
  const close = (to: number) => {
    if (sFrom >= 0 && to - sFrom > summit.to - summit.from) summit = { from: sFrom, to };
  };
  for (let i = 0; i < n; i++) {
    if (log.hour[i]! >= NIGHT_END_HOUR) {
      close(i);
      sFrom = -1;
      continue;
    }
    const joins = sFrom >= 0 && log.day[i] === log.day[i - 1] && ts[i]! - ts[i - 1]! <= NIGHT_SESSION_GAP_MS;
    if (!joins) {
      close(i);
      sFrom = i;
    }
  }
  close(n);
  if (summit.to - summit.from >= NIGHT_SUMMIT_MIN) {
    const p = rankSenders(ctx, summit.from, summit.to, 3);
    out.push(moment('night-summit', ts[summit.from]!, ts[summit.to - 1]!, summit.to - summit.from, p.distinct, p.ids));
  }

  // opener
  out.push(moment('opener', ts[0]!, ts[0]!, 0, 0, [ctx.memberIds[log.sender[0]!]!]));
  return out;
}

/** Floating ts of 00:00 on a 'YYYY-MM-DD' date. */
function dateTs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y!, (m ?? 1) - 1, d ?? 1);
}

/** Member moments in MEMBER_MOMENT_KINDS order; kinds that don't apply are omitted. */
export function memberMoments(
  ctx: MomentContext,
  member: number,
  indices: ArrayLike<number>,
  streak: Streak,
  run: Run | null,
): Moment[] {
  const { log } = ctx;
  const id = ctx.memberIds[member]!;
  const out: Moment[] = [];
  const n = indices.length;
  if (n === 0) return out;

  // my-peak-day: busiest own day (earliest on ties), start = their first message that day
  let bestCount = 0;
  let bestFirst = indices[0]!;
  for (let a = 0; a < n; ) {
    const d = log.day[indices[a]!]!;
    let b = a;
    while (b < n && log.day[indices[b]!] === d) b++;
    if (b - a > bestCount) {
      bestCount = b - a;
      bestFirst = indices[a]!;
    }
    a = b;
  }
  out.push(moment('my-peak-day', log.ts[bestFirst]!, log.ts[bestFirst]!, bestCount, 0, [id]));

  // latest-night: largest minutes after midnight among 00:00-04:59 messages (earliest on ties)
  let lateMin = -1;
  let lateAt = -1;
  // longest-absence: largest gap between own consecutive messages with >= 1 group message in between
  let absGap = 0;
  let absFrom = -1;
  let absTo = -1;
  for (let k = 0; k < n; k++) {
    const i = indices[k]!;
    if (log.hour[i]! < NIGHT_END_HOUR) {
      const minutes = Math.floor((log.ts[i]! - log.day[i]! * DAY_MS) / MINUTE_MS);
      if (minutes > lateMin) {
        lateMin = minutes;
        lateAt = i;
      }
    }
    if (k > 0) {
      const p = indices[k - 1]!;
      const g = log.ts[i]! - log.ts[p]!;
      if (i - p - 1 >= 1 && g > absGap) {
        absGap = g;
        absFrom = p;
        absTo = i;
      }
    }
  }
  if (lateAt >= 0) out.push(moment('latest-night', log.ts[lateAt]!, log.ts[lateAt]!, lateMin, 0, [id]));
  const absDays = Math.floor(absGap / DAY_MS);
  if (absFrom >= 0 && absDays >= MIN_ABSENCE_DAYS) {
    out.push(moment('longest-absence', log.ts[absFrom]!, log.ts[absTo]!, absDays, absTo - absFrom - 1, [id]));
  }

  if (run && run.len >= MIN_MONOLOGUE) {
    out.push(moment('longest-monologue', log.ts[run.start]!, log.ts[run.end]!, run.len, 0, [id]));
  }

  if (streak.days >= MIN_STREAK_MOMENT_DAYS && streak.start && streak.end) {
    out.push(moment('streak', dateTs(streak.start), dateTs(streak.end), streak.days, 0, [id]));
  }
  return out;
}
