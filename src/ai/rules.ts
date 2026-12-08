/**
 * Rule-based fallback for the AI features. Pure and synchronous: used when the model is
 * blocked, fails, times out or the user skips it, and as the instant first result.
 *  - Vibe: keyword + emoji matches (vibes.json + built-in lexicon) with habit nudges, smoothed.
 *  - Twin: style + active hours only (0.6 / 0.4).
 *  - Song: tag overlap + mood distance (+ language, popularity), unique within the group.
 */
import type { AiInput, AiResults, MemberAi, SongsFile, VibesFile } from '../types';
import { TWIN_WEIGHTS_RULES } from './config';
import { sanitizeContent, type AiContent } from './content';
import { groupAsMember, groupSignals, habitContext, type HabitContext } from './habits';
import { toVibeMix, type VibeWeights } from './scoring';
import { assignSongs, buildSongProfile, chatMood, GROUP_KEY, rulesSongScores, spreadMoods, type SongProfile } from './songs';
import { hashString, languageShares, mergeLanguageShares, type LanguageShares } from './text';
import { computeTwins } from './twin';
import { compileVibeRules, groupVibeDistribution, rulesVibeDistribution } from './vibe';

/** Rules vibe distributions (each sums to 1) for every member, in input order. */
export function rulesVibeDistributions(input: AiInput, content: AiContent): VibeWeights[] {
  const ctx = habitContext(input);
  const rules = compileVibeRules(content);
  return input.members.map((m) => rulesVibeDistribution(m, ctx, rules));
}

/** Song profiles for every member (input order) plus the group (last), when there are members. */
export function songProfiles(
  input: AiInput,
  dists: readonly VibeWeights[],
  groupDist: VibeWeights,
  ctx: HabitContext,
): SongProfile[] {
  const langs: LanguageShares[] = input.members.map((m) => languageShares(m.samples));
  // each member's mood from their own texting, pushed apart from the chat's average
  const moods = spreadMoods(input.members.map((m) => chatMood(m)));
  // per-chat seed: the same person gets a different (equally good) song in a different chat
  const chatSeed = hashString(input.members.map((m) => m.id).join('|')).toString(36);
  const profiles: SongProfile[] = input.members.map((m, i) => ({
    ...buildSongProfile(m, dists[i] as VibeWeights, ctx, { langs: langs[i] as LanguageShares, chatMood: moods[i] }),
    seed: `${chatSeed}|${m.id}`,
  }));
  if (input.members.length > 0) {
    const groupLangs = mergeLanguageShares(
      langs,
      input.members.map((m) => m.messages),
    );
    const group = groupAsMember(input);
    profiles.push({
      ...buildSongProfile(group, groupDist, ctx, { isGroup: true, langs: groupLangs, chatMood: chatMood(group), extraSignals: groupSignals(input) }),
      seed: `${chatSeed}|${GROUP_KEY}`,
    });
  }
  return profiles;
}

/** Assemble AiResults from per-member vibe distributions, twins and song picks. */
export function assembleResults(
  source: AiResults['source'],
  input: AiInput,
  dists: readonly VibeWeights[],
  groupDist: VibeWeights,
  twins: Record<string, MemberAi['twin']>,
  songs: Map<string, MemberAi['song']>,
): AiResults {
  const members: Record<string, MemberAi> = {};
  input.members.forEach((m, i) => {
    members[m.id] = {
      vibe: toVibeMix(dists[i] as VibeWeights),
      twin: twins[m.id] ?? null,
      song: songs.get(m.id) ?? null,
    };
  });
  return { source, members, group: { vibe: toVibeMix(groupDist), song: songs.get(GROUP_KEY) ?? null } };
}

/**
 * `data.songs` is the merged catalogue (e.g. `{ version: 1, songs: await loadSongCatalogue() }`);
 * several SongsFile objects in an array are also accepted and merged.
 */
export function computeRulesAi(
  input: AiInput,
  data: { vibes: VibesFile; songs: SongsFile | readonly SongsFile[] },
): AiResults {
  const content = sanitizeContent(data);
  const ctx = habitContext(input);
  const dists = rulesVibeDistributions(input, content);
  const groupDist = groupVibeDistribution(
    dists,
    input.members.map((m) => m.messages),
  );
  const twins = computeTwins(input, { weights: TWIN_WEIGHTS_RULES });
  const profiles = songProfiles(input, dists, groupDist, ctx);
  const songs = content.songs.songs;
  const scores = profiles.map((p) => rulesSongScores(p, songs));
  const picks = assignSongs(profiles, scores, content);
  return assembleResults('rules', input, dists, groupDist, twins, picks);
}
