/**
 * Share / download control for the story chrome. Tapping it pauses the story (music and clock)
 * while the card is exported, shows a spinner, then opens the share sheet or downloads the PNG.
 * The story resumes afterwards unless it was already paused. The surrounding chrome stops
 * pointer events, so a tap here never navigates or starts hold-to-pause.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CardSpec, StoryCtx } from '../ui/story/types';
import { canShareImages } from './deliver';
import { prefetchExporter, shareCard } from './shareCard';

/**
 * Loads the export chunk once the story is up and the browser is idle (Safari has no
 * requestIdleCallback: a short timeout instead), so the first tap doesn't wait for it.
 */
function useIdlePrefetch() {
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetchExporter, { timeout: 5000 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(prefetchExporter, 2500);
    return () => clearTimeout(t);
  }, []);
}

export interface ShareButtonProps {
  ctx: StoryCtx;
  cards: CardSpec[];
  index: number;
  setPaused: (paused: boolean) => void;
  isPaused: () => boolean;
}

type State = 'idle' | 'busy' | 'error';

function ShareIcon() {
  return (
    <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 10V1.8M5 4.6l3-3 3 3M4.5 7H3v7.2h10V7h-1.5" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 1.8V10M4.8 6.8 8 10l3.2-3.2M2.5 13.8h11" />
    </svg>
  );
}

export function ShareButton({ ctx, cards, index, setPaused, isPaused }: ShareButtonProps) {
  const [state, setState] = useState<State>('idle');
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const share = useMemo(() => canShareImages(), []);
  useIdlePrefetch();

  const onClick = async () => {
    if (busy.current) return;
    busy.current = true;
    const wasPaused = isPaused();
    setPaused(true);
    setState('busy');
    let failed = false;
    try {
      await shareCard({ ctx, cards, index });
    } catch {
      failed = true;
    }
    busy.current = false;
    if (!mounted.current) return;
    setState(failed ? 'error' : 'idle');
    if (failed) setTimeout(() => mounted.current && setState((s) => (s === 'error' ? 'idle' : s)), 2500);
    if (!wasPaused) setPaused(false);
  };

  const label = state === 'busy' ? 'Making the image' : state === 'error' ? 'Could not make the image' : share ? 'Share this card' : 'Download this card';
  return (
    <button
      type="button"
      className="chip grid h-6 w-6 place-items-center rounded-full text-[11px] leading-none"
      onClick={() => void onClick()}
      onPointerDown={prefetchExporter}
      onPointerEnter={prefetchExporter}
      onFocus={prefetchExporter}
      aria-label={label}
      title={label}
      aria-busy={state === 'busy'}
      disabled={state === 'busy'}
    >
      {state === 'busy' ? (
        <span aria-hidden className="block h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent" />
      ) : state === 'error' ? (
        <span aria-hidden>!</span>
      ) : share ? (
        <ShareIcon />
      ) : (
        <DownloadIcon />
      )}
    </button>
  );
}
