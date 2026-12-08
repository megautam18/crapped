/**
 * Card order, field placement and soundtrack energy for each story. The arc follows the music:
 * intro (pads) -> groove -> full -> build (riser, 1 bar) -> impact on the title reveal.
 */
import * as D from './cards/dm';
import * as G from './cards/group';
import * as M from './cards/member';
import { ErasCard, MomentCard1, MomentCard2, MomentCard3, storyEras, storyMoments } from './cards/moments';
import { isDm } from './duo';
import { buildReceipts } from './receipts';
import type { CardSpec, StoryCtx } from './types';

const hasEras = (ctx: StoryCtx) => storyEras(ctx).length > 0;
const hasMoment = (i: number) => (ctx: StoryCtx) => storyMoments(ctx).length > i;

export const MEMBER_CARDS: CardSpec[] = [
  { id: 'intro', label: 'Intro', field: 'top', energy: 0, Component: M.IntroCard },
  { id: 'eras', label: 'Your eras', field: 'foot', energy: 1, Component: ErasCard, when: hasEras },
  { id: 'moment-1', label: 'Moment', field: 'top', energy: 1, Component: MomentCard1, when: hasMoment(0) },
  { id: 'moment-2', label: 'Moment', field: 'bottom', energy: 2, Component: MomentCard2, when: hasMoment(1) },
  { id: 'moment-3', label: 'Moment', field: 'top', energy: 2, Component: MomentCard3, when: hasMoment(2) },
  { id: 'words', label: 'Words', field: 'top', energy: 2, Component: M.WordsCard },
  { id: 'receipts', label: 'Receipts', field: 'foot', energy: 2, Component: M.ReceiptsCard, when: (ctx) => !!ctx.member && buildReceipts(ctx.stats, ctx.member, ctx.roastLevel, '').length >= 2 },
  { id: 'vibe', label: 'Vibe', field: 'bottom', energy: 2, Component: M.VibeCard, ai: true },
  { id: 'twin', label: 'Text Twin', field: 'top', energy: 1, Component: M.TwinCard, ai: true },
  { id: 'people', label: 'Your people', field: 'bottom', energy: 2, Component: M.PeopleCard },
  { id: 'stand', label: 'Where you stand', field: 'foot', energy: 2, Component: M.StandCard },
  { id: 'song', label: 'Song', field: 'bottom', energy: 1, Component: M.SongCard, ai: true },
  { id: 'build', label: 'Drumroll', field: 'bottom', energy: 3, bars: 1, Component: M.BuildCard },
  { id: 'title', label: 'Title', field: 'top', energy: 2, impact: true, Component: M.TitleCard },
  { id: 'summary', label: 'Summary', field: 'foot', energy: 1, Component: M.SummaryCard },
];

export const GROUP_CARDS: CardSpec[] = [
  { id: 'g-intro', label: 'Intro', field: 'top', energy: 0, Component: G.GIntroCard },
  { id: 'g-totals', label: 'Totals', field: 'bottom', energy: 1, Component: G.GTotalsCard },
  { id: 'g-leaderboard', label: 'Leaderboard', field: 'foot', energy: 1, Component: G.GLeaderboardCard },
  { id: 'g-eras', label: 'The year in eras', field: 'foot', energy: 1, Component: ErasCard, when: hasEras },
  { id: 'g-moment-1', label: 'Moment', field: 'top', energy: 2, Component: MomentCard1, when: hasMoment(0) },
  { id: 'g-moment-2', label: 'Moment', field: 'bottom', energy: 2, Component: MomentCard2, when: hasMoment(1) },
  { id: 'g-moment-3', label: 'Moment', field: 'top', energy: 2, Component: MomentCard3, when: hasMoment(2) },
  { id: 'g-duo', label: 'Top duo', field: 'top', energy: 2, Component: G.GDuoCard },
  { id: 'g-awards-1', label: 'Awards', field: 'bottom', energy: 2, Component: G.GAwardsCard1 },
  { id: 'g-awards-2', label: 'Awards', field: 'top', energy: 2, Component: G.GAwardsCard2 },
  { id: 'g-words', label: 'Words', field: 'bottom', energy: 2, Component: G.GWordsCard },
  { id: 'g-vibe', label: 'Group vibe', field: 'top', energy: 1, Component: G.GVibeCard, ai: true },
  { id: 'g-song', label: 'Anthem', field: 'bottom', energy: 1, Component: G.GSongCard, ai: true },
  { id: 'g-build', label: 'Drumroll', field: 'bottom', energy: 3, bars: 1, Component: G.GBuildCard },
  { id: 'g-titles', label: 'Titles', field: 'foot', energy: 2, impact: true, Component: G.GTitlesCard },
];

/** One-on-one chats: the two of you, side by side. */
export const DM_CARDS: CardSpec[] = [
  { id: 'd-intro', label: 'Intro', field: 'top', energy: 0, Component: D.DIntroCard },
  { id: 'd-split', label: 'Who texts more', field: 'bottom', energy: 1, Component: D.DSplitCard },
  { id: 'd-first', label: 'Who texts first', field: 'foot', energy: 1, Component: D.DFirstCard },
  { id: 'd-eras', label: 'Your eras', field: 'foot', energy: 1, Component: ErasCard, when: hasEras },
  { id: 'd-activity', label: 'Activity', field: 'bottom', energy: 2, Component: D.DActivityCard },
  { id: 'd-reply', label: 'Reply speed', field: 'top', energy: 2, Component: D.DReplyCard },
  { id: 'd-night', label: 'Late nights', field: 'bottom', energy: 2, Component: D.DNightCard },
  { id: 'd-words', label: 'Signatures', field: 'top', energy: 2, Component: D.DWordsCard },
  { id: 'd-vibe', label: 'Chat vibe', field: 'bottom', energy: 1, Component: D.DVibeCard, ai: true },
  { id: 'd-song', label: 'Your song', field: 'bottom', energy: 1, Component: D.DSongCard, ai: true },
  { id: 'd-build', label: 'Drumroll', field: 'bottom', energy: 3, bars: 1, Component: D.DBuildCard },
  { id: 'd-title', label: 'Duo title', field: 'top', energy: 2, impact: true, Component: D.DTitleCard },
  { id: 'd-summary', label: 'Summary', field: 'foot', energy: 1, Component: D.DSummaryCard },
];

/** In a DM, comparing yourself to "the group" means comparing to one person: the DM story covers that. */
const GROUP_ONLY = new Set(['twin', 'people', 'stand']);

export function memberCards(dm: boolean): CardSpec[] {
  return dm ? MEMBER_CARDS.filter((c) => !GROUP_ONLY.has(c.id)) : MEMBER_CARDS;
}

/** The cards of the story `ctx` describes, without the ones that have nothing to show. */
export function storyCards(ctx: StoryCtx): CardSpec[] {
  const all = ctx.kind === 'member' ? memberCards(isDm(ctx.stats)) : ctx.kind === 'dm' ? DM_CARDS : GROUP_CARDS;
  return all.filter((c) => !c.when || c.when(ctx));
}
