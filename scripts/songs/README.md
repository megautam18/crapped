# Song catalogue (PRD phase 7)

Builds the committed per-language song files `src/data/songs/{en,hi,pa,ta,te}.json` (each a
`SongsFile`, see `src/types.ts`). The app loads them lazily through the one loader in
`src/ai/songs.ts` and never fetches song data at runtime.

## Inputs

| Input | Where | Committed? |
| --- | --- | --- |
| Spotify Tracks dataset (114k rows, audio features, popularity, genre) | `scripts/songs/data/spotify_tracks.csv` | No (gitignored; bring your own copy) |
| Hand-picked songs with vibe lines (the old `src/data/songs.json`) | `scripts/songs/manual.json` | Yes. Always included; wins duplicates |
| One-time MusicBrainz + ListenBrainz pull | `scripts/songs/raw/` (gzipped JSON responses) | No (gitignored) |

## Status of the current pull (2026-12-08)

The pull was stopped part-way to ship the catalogue; the committed files were built from the
cache as it stood. Done: stages 1-7 (artist and release searches, radio, sitewide, release
expansion, popularity, LB metadata for 30,564 recordings) and 28 of 141 batches of stage 8.
Left: about 113 batches of stage 8 (~9,000 release languages; recordings without one fall back to
language-named crowd tags or are left out) and all of stage 9 (up to 600 per-track searches for
dataset `indian`/`pop-film` tracks; 558 of them are currently unresolved and dropped). At
MusicBrainz's current pace (frequent "server busy" 503s) that is roughly 25-30 minutes.

To resume, run `npm run songs:pull` (it continues from the cache and skips everything already
fetched), then `npm run songs:build`.

## Re-pull and re-build

```sh
npm run songs:pull                 # resumable; ~30-50 min on a cold cache, seconds when cached
npm run songs:build                # offline + deterministic; prints counts, tags and sizes
npx vitest run scripts/songs       # helper tests (tag/mood mapping, dedupe, filters, language)
```

The pull caches every response under `raw/<kind>/`, so re-running it only fetches what is
missing (after a time limit, a crash or a network error). To refresh the catalogue for a new
release, delete `scripts/songs/raw/` (or just the kinds you want fresh) and pull again.

Useful pull options (`npm run songs:pull -- --option=value`):

- `--max-minutes=45` stop starting new requests after this long (re-run to continue)
- `--seeds=10` LB radio seed artists per language
- `--recent-releases=120`, `--old-releases=60` most-listened releases per language whose tracks are fetched
- `--min-listens=3`, `--meta-max=40000` which candidates get LB metadata
- `--dataset-limit=600` per-track MB searches for dataset `indian`/`pop-film` tracks
- `--only=7,8` run only some stages; `--dry-run` fetch nothing

Network etiquette: only `musicbrainz.org` and `api.listenbrainz.org`, one request at a time per
service (MB every 1.5 s, LB every ~1 s), backoff on 503/429, and a generic User-Agent
`chat-wrapped-songs/0.1 ( https://musicbrainz.org/doc/MusicBrainz_API )` that you can override
with `MB_USER_AGENT`. No API keys or tokens. Nothing about users or chats is ever sent.

## What the pull fetches

1. MB artist search by crowd tag per language (bollywood, filmi, punjabi, bhangra, tamil,
   kollywood, telugu, tollywood, desi hip hop, ...) plus a few named seed artists.
2. MB release search by release language (`lang:hin|pan|tam|tel`) per year window.
3. LB artist popularity -> radio seed artists per language.
4. LB radio: `lb-radio/artist/<seed>` (seed + similar artists, with listen counts) and
   `lb-radio/tags?tag=...`.
5. LB sitewide top recordings (this year, last year): recent English hits.
6. LB release popularity -> MB recordings on the most-listened releases (`reid:(...)` searches).
7. LB recording popularity for every candidate; LB metadata (`inc=artist tag release`) for the
   ones with enough listens: title, artists, first release date, crowd tags, canonical release.
8. MB release languages for every release seen (batched `reid:(...)` release searches).
9. Dataset language labels: per-track MB recording searches for `indian`/`pop-film` tracks that
   the pool cannot place, then their release languages.

Endpoints that need a ListenBrainz token (e.g. `popularity/top-recordings-for-artist`,
`metadata/lookup`) are not used.

## What the build does

- **Dataset songs:** filtered (karaoke, instrumental, remix, live, slowed, lofi, cover, teaser,
  instrumentalness >= 0.6, speechiness >= 0.66, odd lengths), deduped by normalised title +
  primary artist (genres of duplicate rows are merged). Mood = valence, energy, danceability,
  tempo; popularity from the dataset; 2-5 tags from `GENRE_TAGS` + `FEATURE_RULES` in `lib.mjs`.
  English = no Indian/non-English genre, artist not mostly in such genres, English-looking title.
  `indian`/`pop-film` language: title script > language word in title/album > same song in the
  MB pool > per-track MB search > the credited artists' clear majority language; else dropped.
- **MusicBrainz songs:** language from the release language (`hin`/`urd` -> hi, `pan`, `tam`,
  `tel`, `eng`), else language-named crowd tags; English only for first releases from 2023 on.
  Tags from crowd tags via `CROWD_TAGS` (recording > release group > artist), mood estimated from
  the tags (mirrors `TAG_MOOD` in `src/ai/songs.ts`), year from the first release date,
  popularity = log-scaled LB listen count (the language's 99th percentile = 90). No vibe line.
- **Merge:** manual songs win duplicates (same base title + an overlapping artist, across all
  languages) and pick up mood/year/popularity from the duplicate; then dataset; then MB.
- **Caps** (manual songs included): en 2000, hi 1500, pa/ta/te 600 each, by popularity, with
  20% of each cap kept for songs first released in 2023 or later.
- Ids are unique slugs across all files; the build validates every file before writing.

## Licences

- MusicBrainz core data (titles, artists, dates, release languages) is CC0.
- MusicBrainz **tags** (crowd tags, used here to derive our vibe tags and mood estimates) are
  **CC BY-NC-SA 3.0**. The shipped files contain only our own derived tags and numbers, not the
  raw tag strings, but treat the catalogue as derived from NC-licensed data: credit MusicBrainz
  and keep the use non-commercial.
- ListenBrainz data (listen counts) is CC0.
- The Spotify Tracks dataset is the user's own copy and is never committed; only derived
  numbers (popularity, mood) and titles/artists end up in the catalogue.
