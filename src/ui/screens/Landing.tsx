import { motion } from 'framer-motion';
import { useRef, useState } from 'react';
import { Field } from '../shader/Field';
import { BlackHole, type Point } from './BlackHole';
import { ThemeToggle } from './ThemeToggle';

export interface LandingProps {
  /** `from` is where the file appeared on screen, so the drop animation can start there. */
  onFile: (file: File, from: Point | null) => void;
  onDemo: (from: Point | null) => void;
  onDemoDm: (from: Point | null) => void;
  /** Set while the chosen file is falling into the black hole. */
  dropping: { name: string; from: Point | null; key: number } | null;
  onGulp: () => void;
  onDropped: () => void;
  error: string | null;
  night: boolean;
  onNight: (n: boolean) => void;
}

const STEPS = {
  android: ['Open the group in WhatsApp', 'Tap ⋮ → More → Export chat', 'Choose Without media', 'Save the file, then drop it here'],
  iphone: ['Open the group, tap its name', 'Scroll down → Export Chat', 'Choose Without Media', 'Save to Files, then drop the .zip here'],
};

function centerOf(el: Element | null): Point | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

const rise = (i: number) => ({
  initial: { opacity: 0, y: 24 },
  animate: { opacity: 1, y: 0 },
  transition: { delay: 0.08 * i, duration: 0.7, ease: [0.2, 0.8, 0.2, 1] as const },
});

export function Landing({ onFile, onDemo, onDemoDm, dropping, onGulp, onDropped, error, night, onNight }: LandingProps) {
  const input = useRef<HTMLInputElement>(null);
  const zone = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(false);
  const [os, setOs] = useState<'android' | 'iphone'>(/iPhone|iPad/.test(navigator.userAgent) ? 'iphone' : 'android');

  return (
    <div className="relative min-h-dvh overflow-x-hidden bg-bg text-fg">
      <Field
        className="pointer-events-none fixed inset-0 h-full w-full"
        mode={night ? 'orbit' : 'halftone'}
        bg={night ? '#07080B' : '#F4F0E6'}
        stops={night ? ['#FF3B2F', '#FFE7C2', '#3D6BFF'] : ['#9DB4FF', '#3A5BFF', '#1A2A9C']}
        mask={night ? [0.9, 0.32] : [0.92, 0.26]}
        strength={1}
        pitch={night ? 9 : 5}
        logicalWidth={420}
        seed={1.3}
      />
      {/* the page is pulled towards the hole while the file falls in */}
      <motion.div
        initial={false}
        animate={dropping ? { scale: 0.82, opacity: 0, y: 30 } : { scale: 1, opacity: 1, y: 0 }}
        transition={{ duration: 0.9, ease: [0.5, 0, 0.75, 0] }}
        style={{ transformOrigin: '50% 50vh', pointerEvents: dropping ? 'none' : undefined }}
        className="relative mx-auto flex min-h-dvh max-w-md flex-col px-6 pt-6 pb-10 lg:max-w-6xl lg:px-12 lg:pt-10"
      >
        <header className="mono flex items-center justify-between text-[10px] tracking-[0.16em] text-fg/60 uppercase">
          <span>Chat Wrapped · 2026</span>
          <ThemeToggle night={night} onChange={onNight} className="glass h-8 w-8 text-fg" />
        </header>

        <div className="lg:mt-[10vh] lg:grid lg:grid-cols-[1.15fr_1fr] lg:items-start lg:gap-20">
          <div className="mt-[9vh] lg:mt-0">
            <motion.h1 {...rise(0)} className="display text-[64px] leading-[0.9] lg:text-[88px] xl:text-[112px]">
              Your group chat,
              <br />
              <span className="text-hot">wrapped.</span>
            </motion.h1>
            <motion.p {...rise(1)} className="mt-5 max-w-sm text-[16px] leading-snug text-fg/70 lg:max-w-md lg:text-[19px]">
              Stats, titles, roasts, a Text Twin and a theme song for everyone in the chat. Group chats and one-on-one DMs.
              Built from your WhatsApp export, right here in your browser.
            </motion.p>
            <motion.p {...rise(2)} className="mono mt-8 hidden text-[10px] leading-relaxed tracking-[0.12em] text-fg/55 uppercase lg:block">
              Your chat stays on your device. Nothing is uploaded, stored or tracked.
            </motion.p>
          </div>

          <div className="lg:pt-4">
            <motion.div
              {...rise(2)}
              ref={zone}
              role="button"
              tabIndex={0}
              whileHover={{ scale: 1.015 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => input.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                const f = e.dataTransfer.files[0];
                if (f) onFile(f, { x: e.clientX, y: e.clientY });
              }}
              className={`glass mt-8 cursor-pointer rounded-3xl p-6 text-center transition-colors lg:mt-0 lg:py-12 ${drag ? 'border-fg/50' : ''}`}
            >
              <div className="display text-[26px] lg:text-[32px]">{drag ? 'Let go to start' : 'Drop your chat export'}</div>
              <div className="mono mt-2 text-[10px] tracking-[0.14em] text-fg/55 uppercase">.txt, .zip or a saved Wrapped · tap to choose</div>
              <input
                ref={input}
                type="file"
                accept=".txt,.zip,.json,text/plain,application/zip,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onFile(f, centerOf(zone.current));
                  e.target.value = '';
                }}
              />
            </motion.div>
            {error ? <p className="mt-3 rounded-2xl bg-[#FF3B2F]/15 px-4 py-3 text-[14px] text-[#d8412f]">{error}</p> : null}

            <motion.div {...rise(3)} className="mono mt-3 flex flex-wrap items-center justify-center gap-x-1 text-[10px] tracking-[0.14em] text-fg/80 uppercase">
              <span className="text-fg/55">No export handy? Try a demo</span>
              <button type="button" onClick={(e) => onDemo(centerOf(e.currentTarget))} className="rounded-full px-2 py-2 uppercase underline underline-offset-4 hover:text-hot">
                group
              </button>
              <span className="text-fg/40">or</span>
              <button type="button" onClick={(e) => onDemoDm(centerOf(e.currentTarget))} className="rounded-full px-2 py-2 uppercase underline underline-offset-4 hover:text-hot">
                DM →
              </button>
            </motion.div>

            <motion.section {...rise(4)} className="glass mt-6 rounded-3xl p-5">
              <div className="flex items-center justify-between">
                <span className="mono text-[10px] tracking-[0.16em] text-fg/55 uppercase">How to export</span>
                <div className="flex rounded-full border border-fg/10 p-0.5">
                  {(['android', 'iphone'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setOs(k)}
                      className={`mono rounded-full px-3 py-1 text-[10px] tracking-[0.12em] uppercase transition-colors ${os === k ? 'bg-fg text-bg' : 'text-fg/70'}`}
                    >
                      {k === 'android' ? 'Android' : 'iPhone'}
                    </button>
                  ))}
                </div>
              </div>
              <ol className="mt-3">
                {STEPS[os].map((s, i) => (
                  <motion.li
                    key={`${os}-${s}`}
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: i * 0.05 }}
                    className="hairline flex gap-4 border-t py-2.5 text-[14px] text-fg/80"
                  >
                    <span className="mono w-5 text-[11px] text-fg/40">{String(i + 1).padStart(2, '0')}</span>
                    {s}
                  </motion.li>
                ))}
              </ol>
            </motion.section>
          </div>
        </div>

        <footer className="mt-auto pt-10 lg:hidden">
          <p className="mono text-[10px] leading-relaxed tracking-[0.12em] text-fg/55 uppercase">
            Your chat stays on your device. Nothing is uploaded, stored or tracked.
          </p>
        </footer>
      </motion.div>
      {dropping ? <BlackHole key={dropping.key} name={dropping.name} from={dropping.from} onGulp={onGulp} onDone={onDropped} /> : null}
    </div>
  );
}
