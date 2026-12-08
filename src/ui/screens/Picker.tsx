import type { WrappedStats } from '../../types';
import { formatNumber, ordinal, shortName } from '../format';
import { Field, FieldStill } from '../shader/Field';
import { AnimatePresence, motion } from 'framer-motion';
import { SKIN_IDS, paletteFor, resolveSkin, type Skin, type SkinId } from '../skins';
import { ThemeToggle } from './ThemeToggle';
import type { StoryAi } from '../story/types';

export interface PickerProps {
  title: string;
  stats: WrappedStats;
  skin: SkinId;
  onSkin: (s: SkinId) => void;
  muted: boolean;
  onMute: (m: boolean) => void;
  night: boolean;
  onNight: (n: boolean) => void;
  /** Two-person chat: the shared story is "Our Wrapped". */
  dm: boolean;
  /** The member the viewer said they are (memory only). */
  meId: string | null;
  onMe: (id: string | null) => void;
  ai: StoryAi;
  onSkipAi: () => void;
  /** The model download is waiting for a tap (phone / mobile data). */
  askAi: boolean;
  onStartAi: () => void;
  /** Download this Wrapped as a shareable file (stats + AI results, no messages). */
  onSave: () => void;
  saveError: string | null;
  onOpen: (who: 'group' | string) => void;
  onBack: () => void;
}

function AiStatusLine({ ai, onSkip, ask, onStart }: { ai: StoryAi; onSkip: () => void; ask: boolean; onStart: () => void }) {
  const pct = Math.round(ai.progress * 100);
  if (ask && ai.phase === 'waiting')
    return (
      <div className="glass mt-5 flex items-center gap-3 rounded-2xl px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="mono text-[10px] tracking-[0.12em] text-fg/75 uppercase">Quick vibe rules for now</div>
          <p className="mt-1 text-[12px] leading-snug text-fg/60">Sharper vibes, twins and songs with the on-device AI. One-time 130 MB download, best on wifi.</p>
        </div>
        <button type="button" onClick={onStart} className="mono shrink-0 rounded-full bg-fg px-3.5 py-2 text-[10px] font-semibold tracking-[0.12em] text-bg uppercase">
          Get it
        </button>
      </div>
    );
  const busy = ai.phase === 'downloading' || ai.phase === 'running' || ai.phase === 'waiting';
  const text =
    ai.phase === 'downloading'
      ? `Downloading the on-device AI model · ${pct}%`
      : ai.phase === 'running'
        ? `Reading the vibes on your device · ${pct}%`
        : ai.phase === 'waiting'
          ? 'Getting the AI ready'
          : ai.phase === 'done'
            ? 'Vibes, twins and songs ready'
            : 'Using quick vibe rules (no model)';
  return (
    <div className="glass mt-5 flex items-center gap-3 rounded-2xl px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="mono truncate text-[10px] tracking-[0.12em] text-fg/75 uppercase">{text}</div>
        {busy ? (
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-fg/10">
            <div className="h-full rounded-full bg-fg transition-[width]" style={{ width: `${Math.max(4, pct)}%` }} />
          </div>
        ) : null}
      </div>
      {busy ? (
        <button type="button" onClick={onSkip} className="mono shrink-0 rounded-full bg-fg/10 px-3 py-1.5 text-[10px] tracking-[0.12em] uppercase">
          Skip
        </button>
      ) : null}
    </div>
  );
}

/** A big play tile: live skin preview behind, a scrim so the text always reads, a solid Play button. */
function PlayTile({ skin, kicker, name, seed, primary, onClick }: { skin: Skin; kicker: string; name: string; seed: number; primary?: boolean; onClick: () => void }) {
  const pal = paletteFor(skin, primary ? 1 : 0);
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileHover={{ scale: 1.012 }}
      whileTap={{ scale: 0.98 }}
      className={`group relative block w-full overflow-hidden rounded-3xl text-left ${primary ? 'h-52 lg:h-64' : 'h-40 lg:h-48'}`}
      aria-label={`${kicker}: ${name}`}
    >
      <Field className="absolute inset-0 h-full w-full" mode={skin.mode} bg={pal.bg ?? skin.bg} stops={pal.stops} mask={[0.3, 0.4]} strength={1} pitch={skin.pitch} logicalWidth={360} seed={seed} />
      <div className="absolute inset-0" style={{ background: `linear-gradient(to top, ${skin.bg} 0%, color-mix(in srgb, ${skin.bg} 82%, transparent) 38%, transparent 78%)` }} />
      <div data-skin={skin.id} className="absolute inset-0 flex items-end justify-between gap-4 p-5" style={{ color: skin.ink }}>
        <div className="min-w-0">
          <div className="mono text-[10px] tracking-[0.16em] uppercase" style={{ color: skin.muted }}>
            {kicker}
          </div>
          <div className={`display line-clamp-2 ${primary ? 'text-[38px] lg:text-[48px]' : 'text-[30px] lg:text-[38px]'}`}>{name}</div>
        </div>
        <span
          className="mono inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-[12px] font-semibold tracking-[0.12em] uppercase shadow-lg transition-transform group-hover:translate-x-0.5"
          style={{ background: skin.ink, color: skin.bg }}
        >
          <svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true">
            <path d="M0 0 L10 6 L0 12 Z" fill="currentColor" />
          </svg>
          Play
        </span>
      </div>
    </motion.button>
  );
}

/** Save the finished Wrapped as a file to post in the group: friends open it here with no wait. */
function SaveWrapped({ ai, onSave, ask, error }: { ai: StoryAi; onSave: () => void; ask: boolean; error: string | null }) {
  const busy = ai.phase === 'downloading' || ai.phase === 'running' || (ai.phase === 'waiting' && !ask);
  return (
    <div className="hairline mt-3 flex items-center gap-3 rounded-2xl border px-4 py-3">
      <p className="min-w-0 flex-1 text-[12px] leading-snug text-fg/65">
        {error ?? (busy ? 'When the AI is done, save this Wrapped and post the file in the group. Friends open it here and play instantly.' : 'Post this file in the group: friends open it here and play instantly. It holds the stats on these cards, never your messages.')}
      </p>
      <button
        type="button"
        onClick={onSave}
        disabled={busy || !ai.results}
        className="mono shrink-0 rounded-full bg-fg px-3.5 py-2 text-[10px] font-semibold tracking-[0.12em] text-bg uppercase disabled:opacity-35"
      >
        Save file
      </button>
    </div>
  );
}

export function Picker({ title, stats, skin, onSkin, muted, onMute, night, onNight, dm, meId, onMe, ai, onSkipAi, askAi, onStartAi, onSave, saveError, onOpen, onBack }: PickerProps) {
  const s = resolveSkin(skin, night);
  const me = stats.members.find((m) => m.id === meId) ?? null;
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto max-w-md px-6 pt-6 pb-12 lg:max-w-6xl lg:px-12 lg:pt-10">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={onBack} className="mono text-[10px] tracking-[0.16em] text-fg/60 uppercase">
            ← Start over
          </button>
          <div className="flex items-center gap-2">
            <ThemeToggle night={night} onChange={onNight} className="glass h-8 w-8" />
            <button type="button" onClick={() => onMute(!muted)} className="mono glass rounded-full px-3 py-2 text-[10px] tracking-[0.12em] uppercase">
              {muted ? 'Sound off' : 'Sound on'}
            </button>
          </div>
        </div>

        <div className="lg:mt-8 lg:grid lg:grid-cols-[1fr_1fr] lg:gap-16">
          <div>
            <motion.h1 initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="display mt-6 text-[48px] lg:mt-0 lg:text-[84px]">
              {dm ? 'You two, wrapped.' : 'Whose Wrapped?'}
            </motion.h1>
            <p className="mono mt-2 text-[10px] tracking-[0.14em] text-fg/55 uppercase">
              {title} · {stats.year} · {formatNumber(stats.group.totals.messages)} messages
            </p>

            <AiStatusLine ai={ai} onSkip={onSkipAi} ask={askAi} onStart={onStartAi} />
            <SaveWrapped ai={ai} onSave={onSave} ask={askAi} error={saveError} />

            <section className="mt-6">
              <h2 className="mono text-[10px] tracking-[0.16em] text-fg/55 uppercase">1 · Pick a style</h2>
              <div className="mt-2 grid grid-cols-4 gap-2">
                {SKIN_IDS.map((id, i) => {
                  const k = resolveSkin(id, night);
                  const p = paletteFor(k, 0);
                  return (
                    <motion.button
                      key={id}
                      type="button"
                      onClick={() => onSkin(id)}
                      aria-pressed={id === skin}
                      initial={{ opacity: 0, y: 16 }}
                      animate={{ opacity: id === skin ? 1 : 0.72, y: 0 }}
                      whileHover={{ y: -4, opacity: 1 }}
                      transition={{ delay: i * 0.06 }}
                      className={`relative aspect-[3/4] overflow-hidden rounded-2xl text-left ring-2 ${id === skin ? 'ring-fg' : 'ring-transparent'}`}
                    >
                      {/* a painted still, not a live shader: the play tiles are the only live contexts here */}
                      <FieldStill className="absolute inset-0 h-full w-full" mode={k.mode} bg={p.bg ?? k.bg} stops={p.stops} mask={[0.6, 0.45]} strength={1} pitch={k.pitch} logicalWidth={140} seed={2} />
                      <div data-skin={id} className="absolute inset-x-0 bottom-0 p-2" style={{ color: k.ink }}>
                        <div className="display truncate text-[15px] lg:text-[19px]">{k.name.replace(' Night', '')}</div>
                        {!k.night && !night ? <div className="mono text-[7px] tracking-[0.12em] uppercase opacity-70">Dark only</div> : null}
                      </div>
                    </motion.button>
                  );
                })}
              </div>
              <p className="mt-2 text-[13px] text-fg/55">{s.tagline}. It stays the same for the whole story, with its own soundtrack.</p>
            </section>

            <section className="mt-6">
              <h2 className="mono text-[10px] tracking-[0.16em] text-fg/55 uppercase">2 · Which one is you?</h2>
              <AnimatePresence mode="wait" initial={false}>
                {me ? (
                  <motion.div key="me" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} className="mt-2 flex items-center justify-between gap-3">
                    <span className="text-[17px] font-semibold">
                      You&rsquo;re <span className="text-hot">{shortName(me.name, 24)}</span>
                    </span>
                    <button type="button" onClick={() => onMe(null)} className="mono shrink-0 text-[10px] tracking-[0.12em] text-fg/60 uppercase underline-offset-4 hover:underline">
                      Not you? Change
                    </button>
                  </motion.div>
                ) : (
                  <motion.div key="choose" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {stats.members.map((m) => (
                        <button key={m.id} type="button" onClick={() => onMe(m.id)} className="glass rounded-full px-3.5 py-2 text-[14px] font-medium transition-colors hover:bg-fg hover:text-bg">
                          {shortName(m.name, 18)}
                        </button>
                      ))}
                    </div>
                    <p className="mono mt-2 text-[9px] tracking-[0.12em] text-fg/45 uppercase">Optional. Stays on this device, never saved.</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </section>
          </div>

          <div className="mt-6 lg:mt-0">
            <h2 className="mono text-[10px] tracking-[0.16em] text-fg/55 uppercase">3 · Press play</h2>
            <div className="mt-2 flex flex-col gap-3">
              {me ? <PlayTile skin={s} kicker="Your Wrapped" name={shortName(me.name, 20)} seed={7} primary onClick={() => onOpen(me.id)} /> : null}
              <PlayTile skin={s} kicker={dm ? 'Our Wrapped' : 'The group Wrapped'} name={shortName(title, 22)} seed={5} primary={!me || dm} onClick={() => onOpen('group')} />
            </div>

            <section className="mt-6">
              <h2 className="mono text-[10px] tracking-[0.16em] text-fg/55 uppercase">{me ? 'Or peek at someone else' : 'Or pick a person'}</h2>
              <ul className="mt-2">
                {stats.members.map((m, i) => (
                  <motion.li key={m.id} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.15 + i * 0.04 }}>
                    <button type="button" onClick={() => onOpen(m.id)} className="group hairline flex w-full items-center gap-4 border-t py-3.5 text-left">
                      <span className="mono w-8 text-[11px] text-fg/40">{ordinal(m.rank)}</span>
                      <span className="min-w-0 flex-1 truncate text-[17px] font-semibold transition-transform group-hover:translate-x-1.5 lg:text-[20px]">
                        {m.name}
                        {m.id === meId ? <span className="mono ml-2 rounded-full bg-hot px-1.5 py-0.5 align-middle text-[9px] tracking-[0.12em] text-bg uppercase">You</span> : null}
                      </span>
                      <span className="mono text-[11px] text-fg/50 tabular-nums">{formatNumber(m.messages)}</span>
                      <span className="text-fg/40 transition-transform group-hover:translate-x-1">→</span>
                    </button>
                  </motion.li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
