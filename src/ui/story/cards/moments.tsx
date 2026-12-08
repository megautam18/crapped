/**
 * "Your year in eras" and moment cards ("14 Feb, 2:47 am: 600 messages"). Shared by the group,
 * member and DM stories; which ones a story shows is decided by storyEras/storyMoments, so the
 * registry can drop a card when there is nothing to show (short chats, older saved files).
 */
import type { Era, Moment, MomentKind } from '../../../types';
import { firstName, fitFontSize, formatDate, formatNumber, formatPct, formatTime, plural, shortName, weekdayName } from '../../format';
import { isDm } from '../duo';
import { Body, Chip, Display, Label, Rise, Shell, Slam, StreakDots } from '../kit';
import { GROUP_MOMENT_PRIORITY, MEMBER_MOMENT_PRIORITY, eraNames, eraRange, momentCopy, pickMoments } from '../moments';
import type { CardProps, StoryCtx } from '../types';

/** The eras this story shows: the member's own, or the group's (also for the DM story). */
export function storyEras(ctx: StoryCtx): Era[] {
  return (ctx.member ? ctx.member.eras : ctx.stats.group.eras) ?? [];
}

/**
 * The moments this story shows, in card order. Two when the story also has an eras card,
 * otherwise three, so a member story stays around 12 cards. The DM story has no moment cards.
 */
export function storyMoments(ctx: StoryCtx): Moment[] {
  if (ctx.kind === 'dm') return [];
  const max = storyEras(ctx).length > 0 ? 2 : 3;
  return ctx.member
    ? pickMoments(ctx.member.moments, MEMBER_MOMENT_PRIORITY, max)
    : pickMoments(ctx.stats.group.moments, GROUP_MOMENT_PRIORITY, max);
}

/** {group} in the copy: "the group", or "the chat" for a one-on-one. */
export function groupLabel(ctx: StoryCtx): string {
  return isDm(ctx.stats) ? 'the chat' : 'the group';
}

function nameOf(ctx: StoryCtx): (id: string) => string {
  return (id) => {
    const m = ctx.stats.members.find((x) => x.id === id);
    return m ? firstName(m.name) : '';
  };
}

function perDay(n: number): string {
  return n >= 10 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, '');
}

export function ErasCard({ ctx }: CardProps) {
  const eras = storyEras(ctx);
  const m = ctx.member;
  const names = eraNames(eras, { level: ctx.roastLevel, key: m?.id ?? 'group', name: m ? firstName(m.name) : undefined });
  const biggest = eras.reduce((best, e, i) => (e.share > (eras[best]?.share ?? -1) ? i : best), 0);
  const whose = m ? 'Your' : isDm(ctx.stats) ? 'Your chat\u{2019}s' : 'The group\u{2019}s';
  const lookup = nameOf(ctx);
  return (
    <Shell kicker={m ? 'Your year in eras' : 'The year in eras'}>
      <Rise>
        <Label>
          {whose} {ctx.stats.year}, in {eras.length} eras
        </Label>
      </Rise>
      <div className="relative mt-1 flex flex-col gap-5 pl-5">
        <div className="absolute top-2 bottom-2 left-[5px] w-px" style={{ background: 'var(--line)' }} />
        {eras.map((e, i) => {
          const name = names[i] ?? '';
          const top = e.topMemberId ? lookup(e.topMemberId) : '';
          return (
            <Rise key={e.start} at={1 + i}>
              <div className="relative">
                <span
                  className="absolute top-[3px] -left-5 h-[11px] w-[11px] rounded-full"
                  style={{ background: i === biggest ? 'var(--accent)' : 'var(--ink)', opacity: i === biggest ? 1 : 0.55 }}
                />
                <div className="mono text-[10px] tracking-[0.14em] uppercase" style={{ color: 'var(--muted)' }}>
                  {eraRange(e)} · {formatPct(e.share)}
                </div>
                <Display
                  size={fitFontSize(name, { max: eras.length <= 2 ? 42 : 32, min: 18, width: eras.length <= 2 ? 520 : 280, charWidth: 0.55 })}
                  className={`mt-0.5 ${i === biggest ? 'accent' : ''}`}
                >
                  {name}
                </Display>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {e.topWord ? <Chip>&ldquo;{shortName(e.topWord, 16)}&rdquo;</Chip> : null}
                  {e.topEmoji ? (
                    <Chip>
                      <span className="emoji text-[12px] leading-none">{e.topEmoji}</span>
                    </Chip>
                  ) : null}
                  {top ? <Chip>{shortName(top, 12)} led</Chip> : null}
                  <Chip>{perDay(e.perDay)}/day</Chip>
                </div>
              </div>
            </Rise>
          );
        })}
      </div>
    </Shell>
  );
}

const KICKER: Record<MomentKind, string> = {
  'peak-hour': 'The loudest hour',
  'peak-day': 'The biggest day',
  'longest-silence': 'The great silence',
  'full-house': 'Full house',
  'night-summit': 'The night summit',
  opener: 'First word',
  'my-peak-day': 'Your biggest day',
  'latest-night': 'Your latest night',
  'longest-absence': 'Missing person',
  'longest-monologue': 'The monologue',
  streak: 'The streak',
};

/** Moments that cover a span: the stamp shows the dates instead of a time. */
const SPAN: ReadonlySet<MomentKind> = new Set(['longest-silence', 'longest-absence', 'streak']);

/** What the big number on a moment card counts. */
const UNIT: Partial<Record<MomentKind, string>> = {
  'peak-hour': 'messages',
  'peak-day': 'messages',
  'longest-silence': 'hours',
  'full-house': 'people',
  'night-summit': 'messages',
  'my-peak-day': 'messages',
  'longest-absence': 'days',
  'longest-monologue': 'in a row',
  streak: 'days',
};

/**
 * The big stamp: the date, else the time, else the count, whichever the headline doesn't already
 * say (so "11 Jan" never sits on top of "11 Jan: the day it all kicked off").
 */
function stamp(m: Moment, headline: string): { big: string; unit: string; small: string } {
  const day = formatDate(m.start, { year: false });
  const time = formatTime(m.start);
  const weekday = weekdayName(new Date(m.start).getUTCDay());
  const small = SPAN.has(m.kind) ? `${day} \u{2013} ${formatDate(m.end, { year: false })}` : `${weekday}, ${day} · ${time}`;
  const count = UNIT[m.kind] ? formatNumber(m.value) : '';
  const options = m.kind === 'latest-night' || m.kind === 'opener' ? [time, day] : [day, time, count];
  const big = options.find((o) => o && !headline.includes(o)) ?? options[0]!;
  return { big, unit: big === count ? (UNIT[m.kind] ?? '') : '', small };
}

export function MomentBody({ ctx, moment }: { ctx: StoryCtx; moment: Moment }) {
  const lookup = nameOf(ctx);
  const copy = momentCopy(moment, {
    level: ctx.roastLevel,
    group: groupLabel(ctx),
    nameOf: lookup,
    memberName: ctx.member ? firstName(ctx.member.name) : undefined,
  });
  const s = stamp(moment, copy.headline);
  // group moments: who was there (the copy names at most three)
  const people = ctx.member ? [] : moment.memberIds.map(lookup).filter(Boolean);
  return (
    <Shell kicker={KICKER[moment.kind]}>
      <Rise>
        <Label>{s.small}</Label>
      </Rise>
      <Slam at={1}>
        <div className="flex items-baseline gap-2">
          <Display size={fitFontSize(s.big, { max: 96, min: 48, width: s.unit ? 190 : 300, charWidth: 0.6 })} className="accent">
            {s.big}
          </Display>
          {s.unit ? <Display size={26}>{s.unit}</Display> : null}
        </div>
      </Slam>
      <Rise at={3}>
        <Display size={fitFontSize(copy.headline, { max: 40, min: 24, width: 600, charWidth: 0.55 })}>{copy.headline}</Display>
      </Rise>
      <Rise at={4}>
        <Body>{copy.sub}</Body>
      </Rise>
      {moment.kind === 'streak' ? (
        <Rise at={5}>
          <StreakDots days={moment.value} at={5} />
        </Rise>
      ) : null}
      {people.length > 1 ? (
        <Rise at={5} className="flex flex-wrap gap-1.5">
          {people.slice(0, 6).map((p, i) => (
            <Chip key={`${p}-${i}`}>{shortName(p, 12)}</Chip>
          ))}
          {people.length > 6 ? <Chip>+{plural(people.length - 6, 'more', 'more')}</Chip> : null}
        </Rise>
      ) : null}
    </Shell>
  );
}

function momentSlot(i: number) {
  function MomentCard({ ctx }: CardProps) {
    const m = storyMoments(ctx)[i];
    return m ? <MomentBody ctx={ctx} moment={m} /> : null;
  }
  MomentCard.displayName = `MomentCard${i + 1}`;
  return MomentCard;
}

export const MomentCard1 = momentSlot(0);
export const MomentCard2 = momentSlot(1);
export const MomentCard3 = momentSlot(2);
