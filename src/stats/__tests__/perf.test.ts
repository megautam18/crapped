import { describe, expect, it } from 'vitest';
import { computeStats } from '../index';
import { SENDERS, makeChat } from './perfChat';

describe('performance', () => {
  it('computes 40,000 messages well under 1s', () => {
    const chat = makeChat(40_000);
    // explicit, list-sized swear set (exact + prefix entries) so the test does not depend on swears.ts content
    const swears = ['fuck*', 'shit*', 'bc'];
    for (let i = 0; i < 300; i++) swears.push(i % 3 === 0 ? `zz${i}*` : `zz${i}`);
    const t0 = performance.now();
    const stats = computeStats(chat, { swears });
    const cold = performance.now() - t0;
    const t1 = performance.now();
    computeStats(chat, { swears });
    const warm = performance.now() - t1;
    // timings only, never message text
    console.info(`[perf] computeStats 40k messages: cold ${cold.toFixed(1)}ms, warm ${warm.toFixed(1)}ms`);

    expect(stats.group.totals.messages).toBe(40_000);
    expect(stats.members.length).toBe(SENDERS.length);
    expect(Object.keys(stats.titles).length).toBe(SENDERS.length);
    expect(stats.group.topEmojis.length).toBe(5);
    expect(stats.group.totals.laughs).toBeGreaterThan(0);
    expect(stats.group.totals.swears).toBeGreaterThan(0);
    expect(stats.group.totals.emojis).toBeGreaterThan(0);
    expect(stats.group.awards.tagger).not.toBeNull();
    expect(cold).toBeLessThan(1000);
  });
});
