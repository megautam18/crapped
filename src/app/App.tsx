/**
 * Screen flow: landing -> (loading) -> setup -> (building) -> picker -> story.
 * Chat data lives only in this component's memory and the pipeline worker; nothing is persisted.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { modelNeedsConsent, runAi } from '../ai/client';
import titlesJson from '../data/titles.json';
import vibesJson from '../data/vibes.json';
import type { AiStatus, DateOrder, RoastLevel, TitlesFile, VibesFile } from '../types';
import { Music } from '../ui/audio/music';
import { previewPlayer } from '../ui/audio/preview';
import { demoDmFile, demoFile } from '../ui/demo';
import { firstName } from '../ui/format';
import type { Point } from '../ui/screens/BlackHole';
import { Landing } from '../ui/screens/Landing';
import { Picker } from '../ui/screens/Picker';
import { Progress, Setup } from '../ui/screens/Setup';
import { SKINS, resolveSkin, type SkinId } from '../ui/skins';
import { Story } from '../ui/story/Story';
import { isDm } from '../ui/story/duo';
import { storyCards } from '../ui/story/registry';
import type { StoryAi, StoryCtx } from '../ui/story/types';
import { PipelineClient, asPipelineError } from './pipeline';
import type { BuildResult, ParseSummary, PipelineStage } from './protocol';
import { NO_EDITS, buildSenderMap, senderEditsReducer } from './senderEdits';
import { WrappedFileError, WRAPPED_MAX_BYTES, parseWrapped, serializeWrapped, wrappedFileName } from './wrappedFile';

const TITLES = titlesJson as unknown as TitlesFile;
const VIBES = vibesJson as unknown as VibesFile;

function initialNight(): boolean {
  try {
    const saved = localStorage.getItem('theme');
    if (saved === 'dark' || saved === 'light') return saved === 'dark';
  } catch {
    /* ignore */
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

type Screen =
  | { name: 'landing' }
  | { name: 'loading' }
  | { name: 'setup' }
  | { name: 'building' }
  | { name: 'picker' }
  | { name: 'story'; who: 'group' | string };

function aiFromStatus(prev: StoryAi, s: AiStatus): StoryAi {
  switch (s.state) {
    case 'downloading':
      return { ...prev, phase: 'downloading', progress: s.progress };
    case 'running':
      return { ...prev, phase: 'running', progress: s.progress };
    case 'done':
      return { results: s.results, phase: 'done', progress: 1 };
    case 'skipped':
      return { results: s.results, phase: 'skipped', progress: 1 };
    case 'failed':
      return { results: s.results, phase: 'failed', progress: 1 };
    default:
      return prev;
  }
}

export default function App() {
  const client = useRef<PipelineClient | null>(null);
  const aiAbort = useRef<AbortController | null>(null);
  const music = useRef<Music | null>(null);

  const [screen, setScreen] = useState<Screen>({ name: 'landing' });
  const [stage, setStage] = useState<PipelineStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ParseSummary | null>(null);
  const [edits, dispatch] = useReducer(senderEditsReducer, NO_EDITS);
  const [roastLevel, setRoastLevel] = useState<RoastLevel>('savage');
  const [showText, setShowText] = useState(false);
  const [result, setResult] = useState<BuildResult | null>(null);
  const [ai, setAi] = useState<StoryAi>({ results: null, phase: 'waiting', progress: 0 });
  const [skin, setSkin] = useState<SkinId>('riso');
  const [muted, setMuted] = useState(false);
  const [night, setNight] = useState(initialNight);
  // Which member the viewer is. Derived from chat names, so it lives in memory only: never
  // persisted, and cleared whenever the member list can change (start over, rebuild).
  const [meId, setMeId] = useState<string | null>(null);
  // The model download waits for a tap on phones / mobile data (see modelNeedsConsent).
  const [askAi, setAskAi] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // The black-hole drop animation on the landing page (file name only, for the falling card).
  const [drop, setDrop] = useState<{ name: string; from: Point | null; key: number } | null>(null);
  const dropDone = useRef<(() => void) | null>(null);

  // Theme is a UI preference only (no chat data), so it may persist.
  useEffect(() => {
    document.documentElement.dataset.theme = night ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', night ? '#07080b' : '#f4f0e6');
    try {
      localStorage.setItem('theme', night ? 'dark' : 'light');
    } catch {
      /* storage blocked: fine */
    }
  }, [night]);

  const stopMusic = () => {
    music.current?.stop();
    music.current = null;
  };

  const reset = useCallback(() => {
    aiAbort.current?.abort();
    aiAbort.current = null;
    client.current?.terminate();
    client.current = null;
    stopMusic();
    setSummary(null);
    setResult(null);
    setMeId(null);
    dispatch({ type: 'reset' });
    setAi({ results: null, phase: 'waiting', progress: 0 });
    dropDone.current = null;
    setDrop(null);
    setScreen({ name: 'landing' });
  }, []);

  /**
   * Plays the black-hole drop over the landing page; resolves once the screen is covered. The
   * caller reads the file meanwhile and switches screens after both finish. Skipped (resolves at
   * once) for reduced motion.
   */
  const swallow = (file: File, from: Point | null): Promise<void> => {
    if (reducedMotion()) return Promise.resolve();
    music.current?.fx('whoosh');
    return new Promise((done) => {
      dropDone.current = done;
      setDrop((d) => ({ name: file.name, from, key: (d?.key ?? 0) + 1 }));
    });
  };

  const stopDrop = () => {
    dropDone.current = null;
    setDrop(null);
  };

  useEffect(() => () => reset(), [reset]);

  /** A saved Wrapped (.json): validated, then straight to the picker. Nothing is stored. */
  const openWrapped = async (file: File, from: Point | null) => {
    setError(null);
    if (!music.current) startMusic(skin);
    try {
      if (file.size > WRAPPED_MAX_BYTES) throw new WrappedFileError();
      const anim = swallow(file, from);
      const w = parseWrapped(await file.text());
      await anim;
      stopDrop();
      aiAbort.current?.abort();
      client.current?.terminate();
      client.current = null;
      setSummary(null);
      setMeId(null);
      setRoastLevel(w.roastLevel);
      setShowText(w.showText);
      setResult({
        meta: w.meta,
        stats: w.stats,
        aiInput: { year: w.stats.year, members: [] },
        rulesAi: w.ai,
        timings: { mergeMs: 0, statsMs: 0, aiInputMs: 0, rulesMs: 0, totalMs: 0 },
      });
      setAi({ results: w.ai, phase: 'done', progress: 1 });
      setAskAi(false);
      setScreen({ name: 'picker' });
    } catch (err) {
      stopDrop();
      setError(err instanceof WrappedFileError ? err.message : new WrappedFileError().message);
      setScreen({ name: 'landing' });
    }
  };

  const load = async (file: File, from: Point | null = null) => {
    if (/\.json$/i.test(file.name) || file.type === 'application/json') return openWrapped(file, from);
    setError(null);
    // the drop/click that brought the file in unlocks audio: start the quiet lobby bed
    if (!music.current) startMusic(skin);
    client.current?.terminate();
    const c = new PipelineClient();
    client.current = c;
    setStage(null);
    // The worker reads the file while the black hole plays. If the animation ends first, show
    // the progress screen; if the file is ready first, go straight to setup when it ends.
    let loaded = false;
    const anim = swallow(file, from);
    void anim.then(() => {
      if (loaded || client.current !== c) return;
      stopDrop();
      setScreen({ name: 'loading' });
    });
    try {
      const s = await c.load(file, setStage);
      loaded = true;
      await anim;
      if (client.current !== c) return;
      stopDrop();
      dispatch({ type: 'sync', ids: s.preview.senders.map((x) => x.id) });
      setSummary(s);
      setScreen({ name: 'setup' });
    } catch (err) {
      loaded = true;
      if (client.current !== c) return;
      stopDrop();
      setError(asPipelineError(err).message);
      setScreen({ name: 'landing' });
    }
  };

  const reparse = async (order: DateOrder) => {
    const c = client.current;
    if (!c || summary?.dateOrder === order) return;
    try {
      const s = await c.reparse(order);
      dispatch({ type: 'sync', ids: s.preview.senders.map((x) => x.id) });
      setSummary(s);
    } catch (err) {
      setError(asPipelineError(err).message);
    }
  };

  const build = async () => {
    const c = client.current;
    if (!c || !summary) return;
    if (!music.current) startMusic(skin);
    music.current?.fx('whoosh');
    setStage(null);
    setMeId(null);
    setScreen({ name: 'building' });
    try {
      const r = await c.build(buildSenderMap(summary.preview.senders, edits), summary.preview.year, setStage);
      setResult(r);
      // instant rule-based results (computed in the pipeline worker) first, then the model in the background
      const ask = await modelNeedsConsent();
      setAi({ results: r.rulesAi, phase: 'waiting', progress: 0 });
      setAskAi(ask);
      setScreen({ name: 'picker' });
      if (!ask) startModel(r);
    } catch (err) {
      setError(asPipelineError(err).message);
      setScreen({ name: 'setup' });
    }
  };

  function startModel(r: BuildResult) {
    aiAbort.current?.abort();
    const ctrl = new AbortController();
    aiAbort.current = ctrl;
    setAskAi(false);
    void runAi(r.aiInput, { signal: ctrl.signal, fallback: r.rulesAi, onStatus: (st) => setAi((prev) => aiFromStatus(prev, st)) });
  }

  /**
   * Called inside click handlers so mobile browsers allow audio. Outside a story the track
   * idles at energy 0 (pads and soft hats) as a lobby bed for setup and the picker.
   */
  function startMusic(id: SkinId) {
    stopMusic();
    const m = new Music(SKINS[id].track);
    m.start(muted);
    // same tap: lets the song card start its preview clip later (iOS needs the element unlocked here)
    previewPlayer.unlock();
    music.current = m;
  }

  const openStory = (who: 'group' | string) => {
    startMusic(skin);
    setScreen({ name: 'story', who });
  };

  // The style is picked on the picker and stays locked for the whole story.
  const changeSkin = (id: SkinId) => {
    setSkin(id);
    if (screen.name === 'picker') startMusic(id);
  };

  const changeMute = (m: boolean) => {
    setMuted(m);
    music.current?.setMuted(m);
  };

  /** Downloads the finished Wrapped as a small file (stats + AI results, no messages). */
  const saveWrapped = () => {
    if (!result || !ai.results) return;
    const json = serializeWrapped({ meta: result.meta, stats: result.stats, ai: ai.results, roastLevel, showText });
    // Never hand out a file that won't open: run the exact bytes through the importer first.
    try {
      parseWrapped(json);
      setSaveError(null);
    } catch {
      setSaveError('This Wrapped could not be saved as a file. The story still works here.');
      return;
    }
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = wrappedFileName(title, result.stats.year);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const dm = result ? isDm(result.stats) : false;
  // A DM export is named after the other person, so the shared story is titled with both names.
  const title = dm && result ? result.stats.members.map((m) => firstName(m.name)).join(' & ') : (summary?.title ?? result?.meta.title ?? 'The group chat');

  const storyCtx = useMemo<StoryCtx | null>(() => {
    if (!result || screen.name !== 'story') return null;
    const member = screen.who === 'group' ? null : (result.stats.members.find((m) => m.id === screen.who) ?? null);
    const sk = resolveSkin(skin, night);
    return {
      kind: member ? 'member' : isDm(result.stats) ? 'dm' : 'group',
      meta: result.meta,
      stats: result.stats,
      member,
      ai,
      titles: TITLES,
      vibes: VIBES,
      roastLevel,
      showText,
      skin: sk,
      beat: 60 / sk.track.bpm,
      meId,
    };
  }, [result, screen, skin, night, ai, roastLevel, showText, meId]);

  // Which cards a story has depends only on the stats (eras/moments may be missing), not on the
  // AI results, so the list (and the player's timing) stays stable while the model runs.
  const storyKind = storyCtx?.kind;
  const storyMember = storyCtx?.member;
  const cards = useMemo(
    () => (storyCtx ? storyCards(storyCtx) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [storyKind, storyMember, result],
  );

  switch (screen.name) {
    case 'landing':
      return (
        <Landing
          onFile={(f, from) => void load(f, from)}
          onDemo={(from) => void load(demoFile(), from)}
          onDemoDm={(from) => void load(demoDmFile(), from)}
          dropping={drop}
          onGulp={() => music.current?.fx('impact')}
          onDropped={() => dropDone.current?.()}
          error={error}
          night={night}
          onNight={setNight}
        />
      );
    case 'loading':
      return <Progress stage={stage} />;
    case 'building':
      return <Progress stage={stage} />;
    case 'setup':
      return summary ? (
        <Setup
          summary={summary}
          edits={edits}
          dispatch={dispatch}
          roastLevel={roastLevel}
          onRoastLevel={setRoastLevel}
          showText={showText}
          onShowText={setShowText}
          onDateOrder={(o) => void reparse(o)}
          onBuild={() => void build()}
          onBack={reset}
          night={night}
          onNight={setNight}
        />
      ) : null;
    case 'picker':
      return result ? (
        <Picker
          title={title}
          stats={result.stats}
          skin={skin}
          onSkin={changeSkin}
          muted={muted}
          onMute={changeMute}
          night={night}
          onNight={setNight}
          dm={dm}
          meId={meId}
          onMe={setMeId}
          ai={ai}
          onSkipAi={() => aiAbort.current?.abort()}
          askAi={askAi}
          onStartAi={() => startModel(result)}
          onSave={saveWrapped}
          saveError={saveError}
          onOpen={openStory}
          onBack={reset}
        />
      ) : null;
    case 'story':
      return storyCtx && music.current ? (
        <Story
          key={`${screen.who}-${skin}`}
          title={storyCtx.member ? storyCtx.member.name : title}
          cards={cards}
          ctx={storyCtx}
          music={music.current}
          muted={muted}
          onMute={changeMute}
          onExit={() => {
            startMusic(skin);
            music.current?.fx('whoosh');
            setScreen({ name: 'picker' });
          }}
        />
      ) : null;
  }
}
