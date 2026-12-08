import type { Dispatch } from 'react';
import type { ParseSummary, PipelineStage } from '../../app/protocol';
import { MAX_NAME_LENGTH, groupSenders, mergeTargets, type SenderEditAction, type SenderEdits } from '../../app/senderEdits';
import type { DateOrder, RoastLevel } from '../../types';
import { formatDate, formatNumber, formatRange } from '../format';
import { ThemeToggle } from './ThemeToggle';

const STAGE_LABEL: Record<PipelineStage, string> = {
  reading: 'Reading the file',
  parsing: 'Parsing messages',
  summarising: 'Finding people',
  merging: 'Merging names',
  filtering: 'Picking the year',
  stats: 'Crunching stats',
  'ai-input': 'Preparing the vibe check',
  'ai-rules': 'Reading the vibes',
};

export function Progress({ stage, label }: { stage: PipelineStage | null; label?: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg px-6 text-fg">
      <div className="h-1 w-48 overflow-hidden rounded-full bg-fg/10">
        <div className="h-full w-1/3 animate-[slide_1.1s_ease-in-out_infinite] rounded-full bg-fg" />
      </div>
      <div className="mono text-[11px] tracking-[0.16em] text-fg/70 uppercase">{label ?? (stage ? STAGE_LABEL[stage] : 'Starting')}</div>
    </div>
  );
}

export interface SetupProps {
  summary: ParseSummary;
  edits: SenderEdits;
  dispatch: Dispatch<SenderEditAction>;
  roastLevel: RoastLevel;
  onRoastLevel: (l: RoastLevel) => void;
  showText: boolean;
  onShowText: (v: boolean) => void;
  onDateOrder: (o: DateOrder) => void;
  onBuild: () => void;
  onBack: () => void;
  night: boolean;
  onNight: (n: boolean) => void;
}

function Toggle<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="glass flex rounded-full p-0.5">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={`mono rounded-full px-3 py-1.5 text-[10px] tracking-[0.12em] uppercase ${value === v ? 'bg-fg text-bg' : 'text-fg/70'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Setup(p: SetupProps) {
  const { summary, edits, dispatch } = p;
  const pv = summary.preview;
  const groups = groupSenders(pv.senders, edits);
  const ex = summary.dateExample;

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto max-w-md px-6 pt-6 pb-32 lg:max-w-2xl lg:pt-10">
        <div className="flex items-center justify-between">
          <button type="button" onClick={p.onBack} className="mono text-[10px] tracking-[0.16em] text-fg/60 uppercase">
            ← Start over
          </button>
          <ThemeToggle night={p.night} onChange={p.onNight} className="glass h-8 w-8" />
        </div>
        <h1 className="display mt-6 text-[44px]">{summary.title ?? 'Your chat'}</h1>
        <p className="mono mt-2 text-[10px] tracking-[0.14em] text-fg/55 uppercase">
          Wrapped {pv.year} · {formatRange(pv.rangeStart, pv.rangeEnd)} · {formatNumber(pv.messages)} messages
        </p>

        {pv.isFallbackYear ? (
          <p className="glass mt-4 rounded-2xl px-4 py-3 text-[14px] text-fg/80">
            No messages from {pv.requestedYear} in this file, so this is your {pv.year} Wrapped instead.
          </p>
        ) : null}
        {pv.truncatedStart ? (
          <p className="glass mt-4 rounded-2xl px-4 py-3 text-[14px] text-fg/80">
            Your Wrapped starts from {formatDate(pv.truncatedStart)}. WhatsApp only exports the newest messages, so export
            without media to get as much as possible.
          </p>
        ) : null}

        {summary.ambiguousDateOrder && ex ? (
          <div className="mt-6 rounded-2xl border border-[#FFB000]/40 bg-[#FFB000]/10 p-4">
            <p className="text-[15px]">
              Quick one: in this file, is{' '}
              <span className="mono">
                {String(ex.first).padStart(2, '0')}/{String(ex.second).padStart(2, '0')}/{ex.year}
              </span>{' '}
              day/month or month/day?
            </p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => p.onDateOrder('DMY')} className={`mono rounded-full px-3 py-2 text-[10px] tracking-[0.12em] uppercase ${summary.dateOrder === 'DMY' ? 'bg-fg text-bg' : 'glass'}`}>
                Day first
              </button>
              <button type="button" onClick={() => p.onDateOrder('MDY')} className={`mono rounded-full px-3 py-2 text-[10px] tracking-[0.12em] uppercase ${summary.dateOrder === 'MDY' ? 'bg-fg text-bg' : 'glass'}`}>
                Month first
              </button>
            </div>
          </div>
        ) : null}

        <section className="mt-8">
          <div className="flex items-baseline justify-between">
            <h2 className="mono text-[10px] tracking-[0.16em] text-fg/55 uppercase">People · {groups.length}</h2>
            {Object.keys(edits).length ? (
              <button type="button" onClick={() => dispatch({ type: 'reset' })} className="mono text-[10px] tracking-[0.12em] text-fg/60 uppercase">
                Reset
              </button>
            ) : null}
          </div>
          <p className="mt-1 text-[13px] text-fg/55">Rename people or merge duplicates (like a saved name and a phone number).</p>
          <ul className="mt-3">
            {groups.map((g) => {
              const targets = mergeTargets(pv.senders, edits, g.root.id);
              return (
                <li key={g.root.id} className="hairline border-t py-3">
                  <div className="flex items-center gap-3">
                    <input
                      value={edits[g.root.id]?.name ?? ''}
                      placeholder={g.root.displayName}
                      maxLength={MAX_NAME_LENGTH}
                      onChange={(e) => dispatch({ type: 'rename', id: g.root.id, name: e.target.value })}
                      className="min-w-0 flex-1 bg-transparent text-[16px] font-semibold placeholder:text-fg outline-none focus:placeholder:text-fg/40"
                      aria-label={`Rename ${g.root.displayName}`}
                    />
                    <span className="mono shrink-0 text-[11px] text-fg/50 tabular-nums">{formatNumber(g.total)}</span>
                    <select
                      value=""
                      onChange={(e) => e.target.value && dispatch({ type: 'merge', id: g.root.id, into: e.target.value })}
                      className="mono glass max-w-[96px] shrink-0 rounded-full px-2 py-1 text-[10px] text-fg/70 uppercase"
                      aria-label={`Merge ${g.root.displayName} into`}
                    >
                      <option value="">Merge…</option>
                      {targets.map((t) => (
                        <option key={t.id} value={t.id}>
                          into {t.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                  {g.merged.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {g.merged.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => dispatch({ type: 'merge', id: m.id, into: null })}
                          className="mono glass rounded-full px-2.5 py-1 text-[10px] text-fg/70"
                        >
                          + {m.displayName} ×
                        </button>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>

        <section className="mt-8 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[15px] font-semibold">Roast level</div>
              <div className="text-[13px] text-fg/55">Savage is brutal: swearing, sex jokes, zero mercy. Mild is family-group safe.</div>
            </div>
            <Toggle value={p.roastLevel} options={[['savage', 'Savage'], ['mild', 'Mild']]} onChange={p.onRoastLevel} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-[15px] font-semibold">Show message text</div>
              <div className="text-[13px] text-fg/55">Off keeps real messages off the cards.</div>
            </div>
            <Toggle value={p.showText ? 'on' : 'off'} options={[['off', 'Off'], ['on', 'On']]} onChange={(v) => p.onShowText(v === 'on')} />
          </div>
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-0 bg-gradient-to-t from-bg via-bg to-transparent px-6 pt-8 pb-6">
        <button type="button" onClick={p.onBuild} className="display mx-auto block w-full max-w-md rounded-full bg-fg py-4 text-[20px] text-bg">
          Make the Wrapped
        </button>
      </div>
    </div>
  );
}
