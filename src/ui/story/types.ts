/**
 * Story card contracts. Every card is a component `(props: CardProps) => JSX` rendered inside
 * a fixed logical 360x640 CardFrame. `still` renders the final state (no animation, count-ups at
 * their end value, no interactive chrome) so a card can be exported as an image.
 */
import type { ComponentType } from 'react';
import type { ChatMeta } from '../../app/protocol';
import type { AiResults, MemberStats, RoastLevel, TitlesFile, VibesFile, WrappedStats } from '../../types';
import type { Energy } from '../audio/music';
import type { FieldRegion, Skin } from '../skins';

export type AiPhase =
  /** Waiting for the user to allow the model download (slow / data-saver connection). */
  | 'waiting'
  | 'downloading'
  | 'running'
  | 'done'
  | 'skipped'
  | 'failed';

export interface StoryAi {
  /** Best results so far: instant rules results first, model results once they arrive. null = not ready yet. */
  results: AiResults | null;
  phase: AiPhase;
  /** 0-1 while downloading/running. */
  progress: number;
}

export interface StoryCtx {
  /** 'dm' is the shared story of a two-person chat. */
  kind: 'member' | 'group' | 'dm';
  meta: ChatMeta;
  stats: WrappedStats;
  /** The member whose story this is (null for the group story). */
  member: MemberStats | null;
  ai: StoryAi;
  titles: TitlesFile;
  vibes: VibesFile;
  roastLevel: RoastLevel;
  /** User toggle: allow a short snippet of real message text on the intro card. Default false. */
  showText: boolean;
  /** Active UI version (design pack). */
  skin: Skin;
  /** Seconds per beat of the soundtrack, for beat-length animations. */
  beat: number;
  /** The member the viewer said they are (picker), or null. In memory only, never persisted. */
  meId: string | null;
}

export interface CardProps {
  ctx: StoryCtx;
  /** Render the final, static state (for image export). */
  still: boolean;
}

export interface CardSpec {
  /** Stable within a story (e.g. 'volume', 'g-awards-2'). */
  id: string;
  /** Short human label ("Activity"). */
  label: string;
  /** Where the shader field sits; content uses the rest of the card. */
  field: FieldRegion;
  /** Soundtrack energy while this card shows. */
  energy: Energy;
  /** Length in bars (default: the track's barsPerCard). */
  bars?: number;
  /** Play an impact hit when this card lands (title reveal). */
  impact?: boolean;
  Component: ComponentType<CardProps>;
  /** True for cards that show AI results (vibe, twin, song). */
  ai?: boolean;
  /** Shown only when this returns true (e.g. eras/moment cards need data the chat may not have). */
  when?: (ctx: StoryCtx) => boolean;
}
