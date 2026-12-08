import { describe, expect, it } from 'vitest';
import receiptsJson from '../../data/receipts.json';
import { fakeMember } from '../../stats/__tests__/helpers';
import type { MemberStats, WrappedStats } from '../../types';
import { RECEIPT_COUNT, buildReceipts, type ReceiptsFile } from './receipts';

const data = receiptsJson as ReceiptsFile;

/** True when `text` is some filling of `template`'s placeholders. */
function fills(template: string, text: string): boolean {
  const parts = template.split(/\{\w+\}/);
  let at = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    const j = i === 0 ? (text.startsWith(p) ? 0 : -1) : text.indexOf(p, at);
    if (j < 0) return false;
    at = j + p.length;
  }
  return at === text.length || parts[parts.length - 1] === '';
}

function chat(members: MemberStats[]): WrappedStats {
  return { members, eligibleMemberIds: members.map((m) => m.id) } as unknown as WrappedStats;
}

const worst = fakeMember('a', {
  name: 'Asha Rao',
  messages: 900,
  textMessages: 800,
  swears: { count: 212, top: [{ value: 'bc', count: 120 }] },
  deleted: 30,
  edited: 2,
  killers: 40,
  night: { count: 300, share: 0.33 },
});
const tame = fakeMember('b', { name: 'Bilal', messages: 400, textMessages: 380, swears: { count: 6, top: [{ value: 'damn', count: 6 }] }, deleted: 3, killers: 6 });
const saint = fakeMember('c', { name: 'Chen', messages: 300, textMessages: 300 });

describe('buildReceipts', () => {
  it('leads with the worst offences and fills every placeholder', () => {
    const r = buildReceipts(chat([worst, tame, saint]), worst, 'savage', 'Goa Trip', data);
    expect(r.length).toBeGreaterThan(1);
    expect(r.length).toBeLessThanOrEqual(RECEIPT_COUNT);
    expect(r[0]!.key).toBe('swears');
    expect(r[0]!.value).toContain('bc');
    for (const x of r) expect(x.roast).not.toMatch(/[{}]/);
    // edited (2) is under its threshold
    expect(r.map((x) => x.key)).not.toContain('edited');
  });

  it('is deterministic and uses the Mild copy in Mild', () => {
    const s = chat([worst, tame, saint]);
    expect(buildReceipts(s, worst, 'savage', 'g', data)).toEqual(buildReceipts(s, worst, 'savage', 'g', data));
    const mild = buildReceipts(s, worst, 'mild', 'g', data);
    expect(mild.length).toBeGreaterThan(0);
    for (const x of mild) expect(data.receipts[x.key].mild.some((t) => fills(t, x.roast))).toBe(true);
  });

  it('gives a clean member nothing to show', () => {
    expect(buildReceipts(chat([worst, tame, saint]), saint, 'savage', 'g', data)).toEqual([]);
  });

  it('every copy line uses only known placeholders', () => {
    const known = new Set(['n', 'name', 'group', 'word', 'wc', 'pct', 't', 'who']);
    for (const c of Object.values(data.receipts)) {
      expect(c.savage.length).toBeGreaterThan(0);
      expect(c.mild.length).toBeGreaterThan(0);
      for (const line of [...c.savage, ...c.mild]) for (const m of line.matchAll(/\{(\w+)\}/g)) expect(known.has(m[1]!)).toBe(true);
    }
  });
});
