/**
 * Group story cards. Order and timing live in registry.ts.
 */
import type { Award, GroupStats } from '../../../types';
import {
  firstName,
  fitFontSize,
  formatDate,
  formatDuration,
  formatNumber,
  formatPct,
  formatRange,
  shortName,
} from '../../format';
import { BeatWords, Bar, Body, Chip, Collide, CountUp, Display, Label, PopEmoji, Rise, Row, Shell, Vinyl, YouTag } from '../kit';
import { VibeBody } from './member';
import type { CardProps } from '../types';
import { AiPending, groupName, sortedVibes, titleFor } from './shared';

export function GIntroCard({ ctx }: CardProps) {
  const name = groupName(ctx);
  const t = ctx.stats.group.totals;
  return (
    <Shell kicker={`Group Wrapped · ${ctx.stats.year}`}>
      <Rise>
        <Label>{formatRange(ctx.stats.rangeStart, ctx.stats.rangeEnd)}</Label>
      </Rise>
      <Rise at={1}>
        <Display size={fitFontSize(name, { max: 78, min: 36, width: 300, charWidth: 0.56 })}>{name === 'the group' ? 'The group chat' : name}</Display>
      </Rise>
      <Rise at={2}>
        <Body>
          {t.members} people. One shared brain cell. Here&rsquo;s what you did with it.
        </Body>
      </Rise>
      {ctx.meta.truncatedStart ? (
        <Rise at={4}>
          <Chip>Your Wrapped starts from {formatDate(ctx.meta.truncatedStart)}</Chip>
        </Rise>
      ) : null}
    </Shell>
  );
}

export function GTotalsCard({ ctx }: CardProps) {
  const t = ctx.stats.group.totals;
  return (
    <Shell kicker="Totals">
      <Rise>
        <Label>Together you sent</Label>
      </Rise>
      <Rise at={1}>
        <Display size={fitFontSize(formatNumber(t.messages), { max: 108, min: 52, width: 300, charWidth: 0.6 })} className="accent">
          <CountUp value={t.messages} at={1} />
        </Display>
      </Rise>
      <Rise at={2}>
        <Display size={30}>messages</Display>
      </Rise>
      <Rise at={4} className="mt-3">
        <Row k="Words" v={formatNumber(t.words)} />
        <Row k="Emojis" v={formatNumber(t.emojis)} />
        <Row k="Media" v={formatNumber(t.media)} />
        <Row k="Links" v={formatNumber(t.links)} />
        <Row k="Deleted" v={formatNumber(t.deleted)} />
      </Rise>
    </Shell>
  );
}

export function GLeaderboardCard({ ctx }: CardProps) {
  const all = ctx.stats.group.leaderboard;
  // top 7, but always include the viewer: their row takes the last slot if they rank lower
  const mine = all.findIndex((r) => r.memberId === ctx.meId);
  const rows = all.map((r, rank) => ({ ...r, rank })).slice(0, 7);
  if (mine >= 7) rows[6] = { ...all[mine]!, rank: mine };
  const board = rows;
  const top = board[0]?.messages ?? 1;
  return (
    <Shell kicker="Leaderboard">
      <Rise>
        <Label>Loudest to quietest</Label>
      </Rise>
      <Rise at={1}>
        <Display size={54} className="accent">
          {firstName(board[0]?.name ?? '')} wins.
        </Display>
      </Rise>
      <div className="mt-2 flex flex-col gap-2">
        {board.map((r, i) => (
          <Rise key={r.memberId} at={2 + i * 0.5}>
            <div className="mb-1 flex justify-between text-[13px]">
              <span className="body font-semibold">
                {r.rank + 1}. {shortName(r.name, 18)}
                {r.memberId === ctx.meId ? <YouTag /> : null}
              </span>
              <span className="mono text-[11px] tabular-nums" style={{ color: 'var(--muted)' }}>
                {formatNumber(r.messages)} · {formatPct(r.share)}
              </span>
            </div>
            <Bar pct={r.messages / top} at={2 + i * 0.5} highlight={i === 0} note={8 - i} />
          </Rise>
        ))}
      </div>
    </Shell>
  );
}

export function GDuoCard({ ctx }: CardProps) {
  const duo = ctx.stats.group.topDuo;
  return (
    <Shell kicker="Top duo">
      <Rise>
        <Label>The chat within the chat</Label>
      </Rise>
      {duo ? (
        <>
          <Collide a={shortName(firstName(duo.aName), 10)} b={shortName(firstName(duo.bName), 10)} at={1} size={fitFontSize(firstName(duo.aName) + firstName(duo.bName), { max: 40, min: 24, width: 250, charWidth: 0.58 })} />
          <Rise at={3}>
            <Body>
              {formatNumber(duo.score)} back-and-forths. Everyone else is just the audience. Get a private chat.
            </Body>
          </Rise>
        </>
      ) : (
        <Rise at={1}>
          <Display size={48}>No duo. Everyone talks to the void.</Display>
        </Rise>
      )}
    </Shell>
  );
}

type AwardKey = keyof GroupStats['awards'];
const AWARDS: { key: AwardKey; label: string; fmt: (a: Award) => string }[] = [
  { key: 'nightOwl', label: 'Night owl', fmt: (a) => `${formatPct(a.value)} after midnight` },
  { key: 'starter', label: 'Starts chats', fmt: (a) => `${formatNumber(a.value)} starts` },
  { key: 'killer', label: 'Kills chats', fmt: (a) => `${formatNumber(a.value)} kills` },
  { key: 'fastestReply', label: 'Fastest reply', fmt: (a) => formatDuration(a.value) },
  { key: 'slowestReply', label: 'Slowest reply', fmt: (a) => formatDuration(a.value) },
  { key: 'spammer', label: 'Spam bursts', fmt: (a) => `${formatNumber(a.value)} bursts` },
  { key: 'swearer', label: 'Gutter mouth', fmt: (a) => `${formatNumber(a.value)} swears` },
  { key: 'laugher', label: 'Laugh track', fmt: (a) => `${formatNumber(a.value)} laughs` },
  { key: 'mediaDealer', label: 'Meme dealer', fmt: (a) => `${formatNumber(a.value)} files` },
  { key: 'tagger', label: 'Tagger', fmt: (a) => `${formatNumber(a.value)} tags` },
];

function AwardsCard({ ctx, half }: CardProps & { half: 0 | 1 }) {
  const all = AWARDS.filter((a) => ctx.stats.group.awards[a.key]);
  const mid = Math.ceil(all.length / 2);
  const list = half === 0 ? all.slice(0, mid) : all.slice(mid);
  return (
    <Shell kicker={`Awards ${half + 1}/2`}>
      <Rise>
        <Label>And the awards go to</Label>
      </Rise>
      <Rise at={1}>
        <Display size={52}>{half === 0 ? 'The honours.' : 'The dishonours.'}</Display>
      </Rise>
      <div className="mt-2 flex flex-col gap-3">
        {list.map((a, i) => {
          const w = ctx.stats.group.awards[a.key]!;
          return (
            <Rise key={a.key} at={2 + i * 0.5}>
              <Label>{a.label}</Label>
              <div className="flex items-baseline justify-between gap-2">
                <span className="display text-[26px] leading-none" style={{ color: i === 0 ? 'var(--accent)' : undefined }}>
                  {shortName(w.name, 14)}
                </span>
                <span className="mono text-[11px]" style={{ color: 'var(--muted)' }}>
                  {a.fmt(w)}
                </span>
              </div>
            </Rise>
          );
        })}
      </div>
    </Shell>
  );
}

export const GAwardsCard1 = (p: CardProps) => <AwardsCard {...p} half={0} />;
export const GAwardsCard2 = (p: CardProps) => <AwardsCard {...p} half={1} />;

export function GWordsCard({ ctx }: CardProps) {
  const g = ctx.stats.group;
  return (
    <Shell kicker="Words & emojis">
      <Rise>
        <Label>The group&rsquo;s vocabulary · tap the emojis</Label>
      </Rise>
      <div className="flex items-end gap-3">
        {g.topEmojis.slice(0, 4).map((e, i) => (
          <PopEmoji key={e.value} emoji={e.value} size={i === 0 ? 64 : 42} at={1 + i} caption={`×${formatNumber(e.count)}`} />
        ))}
      </div>
      <Rise at={3} className="mt-2">
        {g.topWords.slice(0, 5).map((w, i) => (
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
      </Rise>
    </Shell>
  );
}

export function GVibeCard({ ctx }: CardProps) {
  const r = ctx.ai.results;
  if (!r) return <Shell kicker="Group vibe"><AiPending ctx={ctx} what="Group vibe" /></Shell>;
  return <VibeBody kicker="Group vibe · for fun" label="This chat is" vibes={sortedVibes(ctx, r.group.vibe).slice(0, 4)} />;
}

export const GSongCard = (p: CardProps) => <AnthemCard {...p} kicker="Group anthem" label={`The official anthem of ${groupName(p.ctx)}`} />;

/** The chat-wide song pick; the DM story reuses it with its own wording. */
export function AnthemCard({ ctx, still, kicker, label }: CardProps & { kicker: string; label: string }) {
  const r = ctx.ai.results;
  if (!r) return <Shell kicker={kicker}><AiPending ctx={ctx} what={kicker} /></Shell>;
  const song = r.group.song;
  return (
    <Shell kicker={kicker}>
      <Rise>
        <Label>{label}</Label>
      </Rise>
      {song ? (
        <>
          <Rise at={1}>
            <Vinyl label={song.title.charAt(0)} size={132} />
          </Rise>
          <Rise at={2}>
            <Display size={fitFontSize(song.title, { max: 60, min: 32, width: 300, charWidth: 0.55 })} className="accent">
              {song.title}
            </Display>
          </Rise>
          <Rise at={3}>
            <Display size={24}>{song.artist}</Display>
          </Rise>
          <Rise at={4}>
            <Body className="opacity-90">{song.reason}</Body>
          </Rise>
          {!still ? (
            <Rise at={5}>
              <a
                href={song.spotifyUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className="chip mono mt-1 inline-flex rounded-full px-3 py-2 text-[10px] tracking-[0.12em] uppercase"
              >
                Find it on Spotify ↗
              </a>
            </Rise>
          ) : null}
        </>
      ) : (
        <Rise at={1}>
          <Display size={48}>No anthem. The silence is the song.</Display>
        </Rise>
      )}
    </Shell>
  );
}

export function GBuildCard({ ctx }: CardProps) {
  return (
    <Shell kicker="Drumroll">
      <Rise>
        <Label>{ctx.stats.members.length} people, judged</Label>
      </Rise>
      <BeatWords text="Everyone gets a title. Nobody gets a say." at={1} size={56} />
    </Shell>
  );
}

export function GTitlesCard({ ctx }: CardProps) {
  const members = ctx.stats.members.slice(0, 9);
  const mine = ctx.stats.members.findIndex((m) => m.id === ctx.meId);
  if (mine >= 9) members[8] = ctx.stats.members[mine]!;
  return (
    <Shell kicker="Everyone's titles">
      <Rise>
        <Label>The verdicts</Label>
      </Rise>
      <div className="mt-1 flex flex-col">
        {members.map((m, i) => {
          const { def } = titleFor(ctx, m.id);
          return (
            <Rise key={m.id} at={1 + i * 0.5}>
              <div className="flex items-center justify-between gap-3 border-t py-2" style={{ borderColor: 'var(--line)' }}>
                <span className="body truncate text-[15px] font-semibold">
                  {shortName(m.name, 16)}
                  {m.id === ctx.meId ? <YouTag /> : null}
                </span>
                <span className="display shrink-0 text-[18px] leading-none" style={{ color: 'var(--accent)' }}>
                  <span className="emoji mr-1">{def?.emoji}</span>
                  {def?.name ?? 'The NPC'}
                </span>
              </div>
            </Rise>
          );
        })}
      </div>
    </Shell>
  );
}
