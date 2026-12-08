import { describe, expect, it } from 'vitest';
import { loadAiContent } from '../../ai/load';
import { computeRulesAi } from '../../ai/rules';
import { parseChatText } from '../../parser';
import { buildWrapped } from '../pipelineCore';
import { manyMemberExport } from './manyMembers';

const NOW = new Date(Date.UTC(2026, 11, 25));

// H1: the instant rules AI runs once, inside the pipeline worker, and stays fast for big groups.
describe('rules AI in the pipeline (H1)', () => {
  it.each([25, 150])('%i members, 40k messages: rules results in the build result, quickly', async (n) => {
    const aiContent = await loadAiContent();
    const raw = parseChatText(manyMemberExport(n, 40_000), {});
    const r = buildWrapped(raw, {}, 2026, { now: NOW, aiContent });
    // timings only, never message text
    console.info(`[perf] ${n} members: stats ${r.timings.statsMs.toFixed(0)}ms, rules AI ${r.timings.rulesMs.toFixed(0)}ms, total ${r.timings.totalMs.toFixed(0)}ms`);

    expect(r.rulesAi.source).toBe('rules');
    expect(Object.keys(r.rulesAi.members).sort()).toEqual(r.aiInput.members.map((m) => m.id).sort());
    expect(r.rulesAi.group.song).not.toBeNull();
    // same answer as computing it separately
    expect(r.rulesAi).toEqual(computeRulesAi(r.aiInput, aiContent));
    // was 1.3 s (25) / 2.4 s (150) in desktop Node before the keyword index; generous for CI noise
    expect(r.timings.rulesMs).toBeLessThan(n > 100 ? 1500 : 800);
  }, 60_000);
});
