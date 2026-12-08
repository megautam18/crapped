/**
 * "Receipts": the member's most damning raw numbers, each with a one-line roast.
 * Every metric is scored by where the member stands in the group (0 = best behaved,
 * 1 = worst offender); the top RECEIPT_COUNT with a real value are shown.
 * Copy lives in src/data/receipts.json (Savage is crude on purpose; Mild is clean).
 */
import receiptsData from '../../data/receipts.json';
import { hashString } from '../../stats/util';
import type { MemberStats, RoastLevel, WrappedStats } from '../../types';
import { firstName, formatDuration, formatNumber } from '../format';

export type ReceiptKey =
  | 'swears'
  | 'deleted'
  | 'edited'
  | 'killers'
  | 'night'
  | 'reply'
  | 'ignored'
  | 'monologue'
  | 'laughs'
  | 'simp'
  | 'words'
  | 'caps'
  | 'media'
  | 'present';

interface ReceiptCopy {
  label: string;
  savage: string[];
  mild: string[];
}

export interface ReceiptsFile {
  version: 1;
  receipts: Record<ReceiptKey, ReceiptCopy>;
}

export interface Receipt {
  key: ReceiptKey;
  label: string;
  /** The headline number, formatted. */
  value: string;
  roast: string;
  /** 0-1, how badly this member does on this metric compared with the group. */
  score: number;
}

export const RECEIPT_COUNT = 5;

interface Metric {
  key: ReceiptKey;
  /** Raw value used for ranking; null = not applicable to this member. */
  raw: (m: MemberStats, s: WrappedStats) => number | null;
  /** true when a LOW value is the embarrassing one. */
  low?: boolean;
  /** Smallest raw value worth calling out (for `low` metrics: the largest). */
  min: number;
  /** Fixed bonus added to the score (pushes the crowd favourites up). */
  bonus?: number;
  value: (m: MemberStats, s: WrappedStats) => string;
  vars: (m: MemberStats, s: WrappedStats) => Record<string, string>;
}

const n = (x: number) => formatNumber(x);

function memberName(s: WrappedStats, id: string): string {
  const m = s.members.find((x) => x.id === id);
  return m ? firstName(m.name) : 'someone';
}

const METRICS: Metric[] = [
  {
    key: 'swears',
    raw: (m) => m.swears.count,
    min: 5,
    bonus: 0.35,
    value: (m) => (m.swears.top[0] ? `${n(m.swears.count)} · "${m.swears.top[0].value}"` : n(m.swears.count)),
    vars: (m) => ({
      n: n(m.swears.count),
      word: m.swears.top[0]?.value ?? 'fuck',
      wc: n(m.swears.top[0]?.count ?? m.swears.count),
    }),
  },
  { key: 'deleted', raw: (m) => m.deleted, min: 3, bonus: 0.15, value: (m) => n(m.deleted), vars: (m) => ({ n: n(m.deleted) }) },
  { key: 'edited', raw: (m) => m.edited, min: 5, value: (m) => n(m.edited), vars: (m) => ({ n: n(m.edited) }) },
  { key: 'killers', raw: (m) => m.killers, min: 5, bonus: 0.1, value: (m) => n(m.killers), vars: (m) => ({ n: n(m.killers) }) },
  {
    key: 'night',
    raw: (m) => m.night.count,
    min: 20,
    bonus: 0.05,
    value: (m) => n(m.night.count),
    vars: (m) => ({ n: n(m.night.count), pct: String(Math.round(m.night.share * 100)) }),
  },
  {
    key: 'reply',
    raw: (m) => (m.reply.samples >= 10 ? m.reply.medianMs : null),
    min: 10 * 60_000,
    value: (m) => formatDuration(m.reply.medianMs ?? 0),
    vars: (m) => ({ t: formatDuration(m.reply.medianMs ?? 0) }),
  },
  {
    key: 'ignored',
    // only meaningful in a group that actually tags people
    raw: (m, s) => (s.members.length > 2 && s.members.reduce((a, x) => a + x.mentions.received, 0) >= 20 ? m.mentions.received : null),
    low: true,
    min: 3,
    value: (m) => n(m.mentions.received),
    vars: (m) => ({ n: n(m.mentions.received) }),
  },
  { key: 'monologue', raw: (m) => m.bursts.longest, min: 8, value: (m) => n(m.bursts.longest), vars: (m) => ({ n: n(m.bursts.longest) }) },
  {
    key: 'laughs',
    raw: (m) => (m.textMessages > 0 ? m.laughs / m.textMessages : null),
    min: 0.1,
    value: (m) => n(m.laughs),
    vars: (m) => ({ n: n(m.laughs) }),
  },
  {
    key: 'simp',
    // share of this member's messages that came straight after one particular person
    raw: (m, s) => (s.members.length > 2 && m.repliesMostTo && m.messages > 0 ? m.repliesMostTo.count / m.messages : null),
    min: 0.2,
    value: (m, s) => (m.repliesMostTo ? memberName(s, m.repliesMostTo.value) : ''),
    vars: (m, s) => ({ n: n(m.repliesMostTo?.count ?? 0), who: m.repliesMostTo ? memberName(s, m.repliesMostTo.value) : 'someone' }),
  },
  { key: 'words', raw: (m) => m.words, min: 5000, value: (m) => n(m.words), vars: (m) => ({ n: n(m.words) }) },
  {
    key: 'caps',
    raw: (m) => (m.textMessages >= 30 ? m.style.capsRatio : null),
    min: 0.15,
    value: (m) => `${Math.round(m.style.capsRatio * 100)}%`,
    vars: (m) => ({ pct: String(Math.round(m.style.capsRatio * 100)) }),
  },
  { key: 'media', raw: (m) => m.media.total, min: 30, value: (m) => n(m.media.total), vars: (m) => ({ n: n(m.media.total) }) },
  {
    key: 'present',
    raw: (m) => m.activity.activeDays,
    min: 120,
    value: (m) => n(m.activity.activeDays),
    vars: (m) => ({ n: n(m.activity.activeDays) }),
  },
];

/** Where `v` sits among `all` (0-1): share of the others that behave better. */
function standing(v: number, all: number[], low: boolean): number {
  if (all.length <= 1) return 0.5;
  let better = 0;
  for (const x of all) if (low ? x > v : x < v) better++;
  return better / (all.length - 1);
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_m, k: string) => vars[k] ?? '');
}

export function buildReceipts(
  stats: WrappedStats,
  member: MemberStats,
  level: RoastLevel,
  groupName: string,
  data: ReceiptsFile = receiptsData as ReceiptsFile,
  count = RECEIPT_COUNT,
): Receipt[] {
  const out: Receipt[] = [];
  for (const metric of METRICS) {
    const copy = data.receipts[metric.key];
    if (!copy) continue;
    const v = metric.raw(member, stats);
    if (v === null || !Number.isFinite(v)) continue;
    if (metric.low ? v > metric.min : v < metric.min) continue;
    const all = stats.members.map((x) => metric.raw(x, stats)).filter((x): x is number => x !== null && Number.isFinite(x));
    const score = standing(v, all, metric.low ?? false) + (metric.bonus ?? 0);
    const lines = copy[level].length ? copy[level] : copy.savage;
    if (!lines.length) continue;
    const line = lines[hashString(`${member.id}|${metric.key}`) % lines.length]!;
    out.push({
      key: metric.key,
      label: copy.label,
      value: metric.value(member, stats),
      roast: fill(line, { name: firstName(member.name), group: groupName, ...metric.vars(member, stats) }),
      score,
    });
  }
  // stable: ties keep METRICS order
  return out
    .map((r, i) => ({ r, i }))
    .sort((a, b) => b.r.score - a.r.score || a.i - b.i)
    .slice(0, count)
    .map((x) => x.r);
}
