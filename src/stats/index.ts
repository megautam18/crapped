/**
 * Stats engine public API (pure, no DOM, no storage, no logging; runs in a Web Worker).
 */
export { computeStats } from './compute';
export type { ComputeOptions } from './compute';
export { assignTitles, TITLE_RULES, TITLE_THRESHOLDS, SCORED_TITLE_IDS } from './titles';
export type { ScoredTitleId } from './titles';
export { renderRoast, pickTitleDef } from './roast';
export { formatDuration, formatNumber } from './format';
export {
  SILENCE_MS,
  MAX_REPLY_GAP_MS,
  BURST_MIN,
  ELIGIBLE_MIN_MESSAGES,
  REPLY_AWARD_MIN_SAMPLES,
} from './constants';
// eras + moments are filled by computeStats; these are their documented thresholds
export {
  ERA_MIN_WEEKS,
  ERA_MIN_RANGE_WEEKS,
  MAX_ERAS,
  MEMBER_ERA_MIN_MESSAGES,
  MEMBER_ERA_MIN_ACTIVE_WEEKS,
} from './eras';
export {
  PEAK_WINDOW_MS,
  MIN_SILENCE_MOMENT_MS,
  FULL_HOUSE_MIN,
  NIGHT_SESSION_GAP_MS,
  NIGHT_SUMMIT_MIN,
  MIN_ABSENCE_DAYS,
  MIN_MONOLOGUE,
  MIN_STREAK_MOMENT_DAYS,
} from './moments';
