/**
 * One-on-one ("DM") story cards: the two of you, side by side. Order and timing live in
 * registry.ts. The viewer, when known, is always `a` and is called "You".
 */
import { motion } from 'framer-motion';
import type { MemberStats } from '../../../types';
import { firstName, fitFontSize, formatDate, formatDayKey, formatDuration, formatHour, formatHourRange, formatNumber, formatPct, formatRange, monthName, plural, shortName, weekdayName } from '../../format';
import { duoTitle, pairOf } from '../duo';
import { BeatWords, Body, Chip, Collide, Columns, Display, Label, PopEmoji, Rise, Row, Shell, Slam, Tilt, useCardEnv, useSfxAt } from '../kit';
import type { CardProps, StoryCtx } from '../types';
import { AnthemCard } from './group';
import { SpinIn, VibeBody } from './member';
import { AiPending, sortedVibes } from './shared';

const HOUR_LABELS = ['12a', '6a', '12p', '6p', '11p'];

function usePair(ctx: StoryCtx) {
  const { a, b } = pairOf(ctx.stats, ctx.meId)!;
  const name = (m: MemberStats) => (m.id === ctx.meId ? 'You' : firstName(m.name));
  /** Picks the verb form for "You" vs a name: v(m, 'carry', 'carries'). */
  const v = (m: MemberStats, you: string, them: string) => (m.id === ctx.meId ? you : them);
  return { a, b, name, v };
}

/** Two-tone bar: `a` in the accent colour, `b` in ink. */
function Split({ a, b, at = 0, labels }: { a: number; b: number; at?: number; labels: [string, string] }) {
  const env = useCardEnv();
  useSfxAt('pop', 4, at, env.beat * 0.75);
  const pa = (a + b ? a / (a + b) : 0.5) * 100;
  return (
    <div>
      <div className="flex h-3 w-full overflow-hidden rounded-full" style={{ background: 'var(--ink)' }}>
        {env.still ? (
          <div className="h-full" style={{ width: `${pa}%`, background: 'var(--accent)' }} />
        ) : (
          <motion.div
            className="h-full"
            style={{ background: 'var(--accent)' }}
            initial={{ width: '50%' }}
            animate={{ width: `${pa}%` }}
            transition={{ delay: (at * env.beat) / 2, duration: env.beat * 1.5, ease: [0.2, 0.8, 0.2, 1] }}
          />
        )}
      </div>
      <div className="mono mt-1.5 flex justify-between gap-2 text-[10px] tracking-[0.12em] uppercase">
        <span className="truncate" style={{ color: 'var(--accent)' }}>
          {labels[0]} · {Math.round(pa)}%
        </span>
        <span className="truncate">
          {Math.round(100 - pa)}% · {labels[1]}
        </span>
      </div>
    </div>
  );
}

export function DIntroCard({ ctx }: CardProps) {
  const { a, b, name } = usePair(ctx);
  const t = ctx.stats.group.totals;
  return (
    <Shell kicker={`Chat Wrapped · ${ctx.stats.year}`}>
      <Rise>
        <Label>{formatRange(ctx.stats.rangeStart, ctx.stats.rangeEnd)}</Label>
      </Rise>
      <Collide a={shortName(name(a), 10)} b={shortName(name(b), 10)} at={1} size={fitFontSize(name(a) + name(b), { max: 44, min: 26, width: 250, charWidth: 0.58 })} />
      <Rise at={3}>
        <Body>{formatNumber(t.messages)} messages between the two of you this year. Let&rsquo;s see who&rsquo;s carrying this.</Body>
      </Rise>
      {ctx.meta.truncatedStart ? (
        <Rise at={4}>
          <Chip>Starts from {formatDate(ctx.meta.truncatedStart)}</Chip>
        </Rise>
      ) : null}
    </Shell>
  );
}

export function DSplitCard({ ctx }: CardProps) {
  const { a, b, name, v } = usePair(ctx);
  const pa = a.messages / Math.max(1, a.messages + b.messages);
  const heavy = a.messages >= b.messages ? a : b;
  const headline = Math.abs(pa - 0.5) < 0.05 ? 'Dead even.' : `${name(heavy)} ${v(heavy, 'carry', 'carries')} this chat.`;
  return (
    <Shell kicker="Who texts more">
      <Rise>
        <Label>Message for message</Label>
      </Rise>
      <Rise at={1}>
        <Display size={fitFontSize(headline, { max: 56, min: 32, width: 300, charWidth: 0.55 })} className="accent">
          {headline}
        </Display>
      </Rise>
      <Rise at={2} className="mt-4">
        <Split a={a.messages} b={b.messages} at={2} labels={[name(a), name(b)]} />
      </Rise>
      <Rise at={4} className="mt-3">
        <Row k={name(a)} v={`${formatNumber(a.messages)} texts · ${formatNumber(a.words)} words`} />
        <Row k={name(b)} v={`${formatNumber(b.messages)} texts · ${formatNumber(b.words)} words`} />
      </Rise>
    </Shell>
  );
}

export function DFirstCard({ ctx }: CardProps) {
  const { a, b, name, v } = usePair(ctx);
  const lead = a.starters >= b.starters ? a : b;
  const headline = a.starters + b.starters === 0 ? 'It never stops.' : `${name(lead)} ${v(lead, 'text', 'texts')} first.`;
  return (
    <Shell kicker="Who texts first">
      <Rise>
        <Label>Breaking the silence</Label>
      </Rise>
      <Rise at={1}>
        <Display size={fitFontSize(headline, { max: 60, min: 34, width: 300, charWidth: 0.55 })}>{headline}</Display>
      </Rise>
      <Rise at={2} className="mt-4">
        <Label className="mb-1.5">Starts the conversation</Label>
        <Split a={a.starters} b={b.starters} at={2} labels={[name(a), name(b)]} />
      </Rise>
      <Rise at={4} className="mt-4">
        <Label className="mb-1.5">Gets the last word</Label>
        <Split a={a.killers} b={b.killers} at={4} labels={[name(a), name(b)]} />
      </Rise>
      <Rise at={6} className="mt-3">
        <p className="mono text-[9px] leading-relaxed tracking-[0.1em] uppercase" style={{ color: 'var(--muted)' }}>
          A conversation starts after 6+ quiet hours.
        </p>
      </Rise>
    </Shell>
  );
}

export function DActivityCard({ ctx }: CardProps) {
  const g = ctx.stats.group;
  const day = g.activity.busiestDay;
  return (
    <Shell kicker="Activity">
      <Rise>
        <Label>Your busiest day</Label>
      </Rise>
      <Rise at={1}>
        <Display size={58} className="accent">
          {day ? formatDayKey(day.date) : 'None'}
        </Display>
      </Rise>
      <Rise at={2}>
        <Body>{day ? `${formatNumber(day.count)} messages in one day. Something definitely happened.` : ''}</Body>
      </Rise>
      <Rise at={3} className="mt-2">
        <Columns values={g.activity.hours} labels={HOUR_LABELS} at={3} describe={(i) => `${formatHourRange(i)} · ${plural(g.activity.hours[i] ?? 0, 'message')}`} />
      </Rise>
      <Rise at={5} className="mt-1 flex flex-wrap gap-2">
        <Chip>Peak {formatHour(g.activity.busiestHour)}</Chip>
        <Chip>{weekdayName(g.activity.busiestWeekday)}s</Chip>
        <Chip>{monthName(g.activity.busiestMonth)}</Chip>
        <Chip>{plural(g.streak.days, 'day')} streak</Chip>
      </Rise>
    </Shell>
  );
}

export function DReplyCard({ ctx }: CardProps) {
  const { a, b, name, v } = usePair(ctx);
  const timed = [a, b].filter((m) => m.reply.medianMs !== null).sort((x, y) => x.reply.medianMs! - y.reply.medianMs!);
  const fast = timed[0];
  const slow = timed[1];
  return (
    <Shell kicker="Reply speed">
      <Rise>
        <Label>Left on read?</Label>
      </Rise>
      {fast && slow && formatDuration(fast.reply.medianMs!) === formatDuration(slow.reply.medianMs!) ? (
        <Rise at={1}>
          <Display size={54} className="accent">
            {ctx.meId ? 'You both' : 'Both of you'} reply in {formatDuration(fast.reply.medianMs!)}.
          </Display>
        </Rise>
      ) : fast ? (
        <>
          <Rise at={1}>
            <Display size={fitFontSize(`${name(fast)} replies in ${formatDuration(fast.reply.medianMs!)}.`, { max: 54, min: 32, width: 300, charWidth: 0.55 })} className="accent">
              {name(fast)} {v(fast, 'reply', 'replies')} in {formatDuration(fast.reply.medianMs!)}.
            </Display>
          </Rise>
          {slow ? (
            <Rise at={2}>
              <Display size={30}>
                {name(slow)} {v(slow, 'take', 'takes')} {formatDuration(slow.reply.medianMs!)}.
              </Display>
            </Rise>
          ) : null}
        </>
      ) : (
        <Rise at={1}>
          <Display size={44}>Too few back-and-forths to time.</Display>
        </Rise>
      )}
      <Rise at={4} className="mt-4">
        <Row k={`${name(a)} · double texts`} v={plural(a.bursts.count, 'burst')} />
        <Row k={`${name(b)} · double texts`} v={plural(b.bursts.count, 'burst')} />
      </Rise>
      <Rise at={5}>
        <p className="mono mt-2 text-[9px] leading-relaxed tracking-[0.1em] uppercase" style={{ color: 'var(--muted)' }}>
          Typical (median) reply. A burst is 5+ texts in a row.
        </p>
      </Rise>
    </Shell>
  );
}

export function DNightCard({ ctx }: CardProps) {
  const { a, b, name, v } = usePair(ctx);
  const total = Math.max(1, ctx.stats.group.totals.messages);
  const share = (a.night.count + b.night.count) / total;
  // the owl is whoever is proportionally more nocturnal, not whoever texts more overall
  const owl = a.night.share >= b.night.share ? a : b;
  return (
    <Shell kicker="Late nights">
      <Rise>
        <Label>Sent between midnight and 5am</Label>
      </Rise>
      <Rise at={1}>
        <Display size={64} className="accent">
          {formatPct(share)}
        </Display>
      </Rise>
      <Rise at={2}>
        <Body>
          {a.night.count + b.night.count === 0
            ? 'Not a single text after midnight. Suspiciously healthy.'
            : `${formatNumber(a.night.count + b.night.count)} late-night texts. ${name(owl)} ${v(owl, 'are', 'is')} the night owl.`}
        </Body>
      </Rise>
      <Rise at={3} className="mt-4">
        <Split a={a.night.count} b={b.night.count} at={3} labels={[name(a), name(b)]} />
      </Rise>
    </Shell>
  );
}

export function DWordsCard({ ctx }: CardProps) {
  const { a, b, name } = usePair(ctx);
  const g = ctx.stats.group;
  const sig = [a, b].map((m) => ({ m, e: m.topEmojis[0] })).filter((x) => x.e);
  return (
    <Shell kicker="Signatures">
      <Rise>
        <Label>Your go-to emojis · tap them</Label>
      </Rise>
      <div className="mt-1 flex items-end gap-6">
        {sig.map((x, i) => (
          <PopEmoji key={x.m.id} emoji={x.e!.value} size={60} at={1 + i} caption={`${name(x.m)} ×${formatNumber(x.e!.count)}`} />
        ))}
      </div>
      <Rise at={3} className="mt-3">
        <Label>Words you both use most</Label>
        <div className="mt-1">
          {g.topWords.slice(0, 4).map((w, i) => (
            <Row
              key={w.value}
              k={String(i + 1).padStart(2, '0')}
              v={
                <span>
                  {w.value} <span style={{ color: 'var(--muted)' }}>×{formatNumber(w.count)}</span>
                </span>
              }
            />
          ))}
        </div>
      </Rise>
    </Shell>
  );
}

export function DVibeCard({ ctx }: CardProps) {
  const r = ctx.ai.results;
  if (!r) return <Shell kicker="Chat vibe"><AiPending ctx={ctx} what="Chat vibe" /></Shell>;
  return <VibeBody kicker="Chat vibe · for fun" label="This chat is" vibes={sortedVibes(ctx, r.group.vibe).slice(0, 4)} />;
}

export const DSongCard = (p: CardProps) => <AnthemCard {...p} kicker="Your song" label="The soundtrack of you two" />;

export function DBuildCard() {
  return (
    <Shell kicker="Drumroll">
      <Rise>
        <Label>Two people, one verdict</Label>
      </Rise>
      <BeatWords text="So what are you two, exactly?" at={1} size={56} />
    </Shell>
  );
}

export function DTitleCard({ ctx }: CardProps) {
  const p = usePair(ctx);
  const t = duoTitle(ctx.stats, p, p.name);
  return (
    <Shell kicker="Your duo title">
      <Tilt max={12}>
        <SpinIn>
          <span className="emoji" style={{ fontSize: 72 }}>
            {t.emoji}
          </span>
        </SpinIn>
        <Slam>
          <Display size={fitFontSize(t.name, { max: 70, min: 36, width: 300, charWidth: 0.55 })} className="accent">
            {t.name}
          </Display>
        </Slam>
      </Tilt>
      <Rise at={3}>
        <Body className="text-[18px]">{t.line}</Body>
      </Rise>
    </Shell>
  );
}

export function DSummaryCard({ ctx }: CardProps) {
  const p = usePair(ctx);
  const { a, b, name } = p;
  const g = ctx.stats.group;
  const t = duoTitle(ctx.stats, p, name);
  const pa = Math.round((a.messages / Math.max(1, a.messages + b.messages)) * 100);
  const first = a.starters >= b.starters ? a : b;
  const timed = [a, b].filter((m) => m.reply.medianMs !== null).sort((x, y) => x.reply.medianMs! - y.reply.medianMs!);
  const song = ctx.ai.results?.group.song;
  const vibe = ctx.ai.results ? sortedVibes(ctx, ctx.ai.results.group.vibe)[0] : undefined;
  return (
    <Shell kicker={`${shortName(`${name(a)} & ${name(b)}`, 26)} · ${ctx.stats.year}`}>
      <Rise>
        <Label>Wrapped</Label>
      </Rise>
      <Rise at={1}>
        <Display size={fitFontSize(t.name, { max: 50, min: 30, width: 300, charWidth: 0.55 })} className="accent">
          <span className="emoji mr-2">{t.emoji}</span>
          {t.name}
        </Display>
      </Rise>
      <Rise at={2} className="mt-2">
        <Row k="Messages" v={formatNumber(g.totals.messages)} />
        <Row k="Split" v={`${name(a)} ${pa}% · ${name(b)} ${100 - pa}%`} />
        <Row k="Streak" v={plural(g.streak.days, 'day')} />
        {g.activity.busiestDay ? <Row k="Busiest day" v={formatDayKey(g.activity.busiestDay.date)} /> : null}
        <Row k="Texts first" v={name(first)} />
        {timed[0] ? <Row k="Faster reply" v={`${name(timed[0])} · ${formatDuration(timed[0].reply.medianMs!)}`} /> : null}
        {vibe ? <Row k="Vibe" v={`${vibe.pct}% ${vibe.label}`} /> : null}
        {song ? <Row k="Song" v={shortName(song.title, 20)} /> : null}
      </Rise>
    </Shell>
  );
}
