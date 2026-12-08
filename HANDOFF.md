# Handoff: WhatsApp Chat Wrapped 2026

**Start here.** This is the single source of truth for picking the project up on a new machine or in a new Claude Code session. `CLAUDE.md` points here. `BUILD_STATUS.md` is the older chronological log; this file supersedes it.

Last updated: 2026-12-08 ~19:15 IST (cloud session, branch `claude/finish-handoff-dec8` on the fork `ItIsNotKeshav/crapped`, PR into `megautam18/crapped`). Nothing is in flight; the TODO queue in section 3 is where to continue.

---

## 1. What it is

A static website. You drop in a WhatsApp chat export (`.txt` or `.zip`) and get a Spotify-Wrapped-style story for the year: one for the whole group, one for each person, and a separate "Our Wrapped" for a one-on-one chat. **Everything runs in the browser.** There is no backend and no analytics, and chat text never leaves the device.

- Live: **https://crapped.vercel.app** (Vercel project `crapped`, owner account `megautam18`). The older build is still at https://chat-wrapped-2026.vercel.app (teammate account `itisnotkeshav`).
- Repo: `megautam18/crapped`. `main` holds "Build 1" plus the teammate's PR #1 (UI, AI, DM stories). This session's work is on the branch described in section 9.

## 2. The spec (PRD summary)

The full spec is `PRD Wrapped 2026.md` in the project root. It is **gitignored on purpose**, so you may not have it. Ask the owner for it. The essentials:

- **Goals:** upload to first story card in < 10 s for 40,000 messages on a mid-range phone (AI may load later); mobile-first; shareable 1080x1920 PNG cards; funny, specific roasts backed by real numbers.
- **Non-goals:** accounts, backend, database, cloud AI APIs, analytics, reading media, matching people outside the chat.
- **Privacy:** chat data only in memory. Nothing chat-derived goes in localStorage, IndexedDB, URLs or logs. Fonts, model and scripts are same-origin. CSP has `connect-src 'self'`. Model files may be cached.
- **Phases:** 1 parser, 2 stats, 3 story UI, 4 share cards, 5 AI (vibe, Text Twin, song), 6 privacy/perf audit, 7 song catalogue. All seven are built (see section 3 for the remaining fixes).
- **Done when:**
  - Android + iPhone exports parse correctly.
  - No out-of-year message is counted.
  - 40k messages show stats in < 10 s on a mid-range phone.
  - No request carries chat data.
  - It works with the AI model blocked.
  - Hinglish chats give sensible vibes.

  The audit (section 6) passed all but the 40k timing for groups of 25+ members.

## 3. Status and what's left (the queue)

### Done
- Phases 1-5 and 7, plus extras: 4 skins, a WebGL shader, a procedural soundtrack, DM story, "Which one is you?", saved Wrapped file, spam filter, model consent on phones.
- Phase 4 share cards (`src/share/**`).
- **UI audit fixes (done 2026-12-08 ~14:50, verified in headless Chrome on `npm run preview` with the production header CSP).** No CSP violations; the pipeline worker parsed the demo; the AI model ran to "Vibes, twins and songs ready" (46 s, no fallback).
  - M1 (`Field.tsx`, `Picker.tsx`): 30 fps cap. No drawing while paused, off-screen or in a hidden tab. DPR ≤ 1.5 on touch. Two-pass halftone, about 8x cheaper on the GPU. `preserveDrawingBuffer` removed. The picker's skin tiles are static (`FieldStill`), with 0-1 live contexts (was 5-6).
  - L6: `--pulse` is written only on Orbit/Ember accent text, quantised. Story style recalc dropped from about 45 to about 5 ms/s.
  - L7: on touch devices `.glass` uses a solid fill instead of backdrop blur.
  - M2: the saved file stores exactly the card's 80-grapheme snippet (`src/ui/snippet.ts` is the single source).
  - L1: saved-file name never contains phone digits.
  - Saved-file validator supports optional `eras`/`moments` (round trip and old files tested).
  - 476 tests green at that point. Minor: there is no favicon (`/favicon.ico` 404). Not verified on real phones.
- Phase 6 audit, with most of its fixes.
- Content: 155 starter songs, gender-neutral Hinglish roasts, and the eras/moments copy (`src/data/eras.json`, `src/data/moments.json`).
- **Phase 7 song catalogue (done 2026-12-08 14:40).** 5,300 songs in `src/data/songs/{en,hi,pa,ta,te}.json`: en 2000, hi 1500, pa/ta/te 600 each. 1.2 MB raw, 207 KB gzip, lazy-loaded. Built from the 155 manual songs (they win duplicates and keep their vibe lines), the Spotify dataset, and MusicBrainz/ListenBrainz. The loader globs only `src/data/songs/*.json`. Greedy song assignment was sped up (100 members: 149 ms → 11 ms). `npx vitest run src/ai scripts/songs` passes (141 tests). Details: `scripts/songs/README.md`.
  - **Pull was stopped early on purpose:** stage 8 (release languages) reached 28/141 batches; stage 9 (resolving the dataset's 558 `indian`/`pop-film` tracks) didn't start. To finish (~25-30 min, rate-limited): `npm run songs:pull` (resumes from `scripts/songs/raw/`, which needs the owner's cache or a fresh pull), then `npm run songs:build`. Needs `scripts/songs/data/spotify_tracks.csv` from the owner.
  - **Known quality issues (optional follow-ups):**
    - Many MusicBrainz songs have no usable crowd tags, so they fall back to per-language default tags. ta/te lean dramatic/romantic; pa leans hype/party. Planned fix: tags from title words and the artist's average mood from the dataset.
    - About 1,100 dataset tracks were moved to hi/pa/ta/te by their artist's usual language. A few are wrong: crossover artists like KSHMR and Hanumankind land in `hi`, and Brazilian "BK" landed in `pa`.
    - planner/dry/spammy/nerdy tags are rare outside the manual list.
    - Credit MusicBrainz (tags are CC BY-NC-SA).
  - Bundle impact: the main chunk is unaffected (songs load lazily); 561.6 KB / 183.6 KB gzip at the end of the session.

- **Eras + moments data (done 2026-12-08 ~15:00).** `computeStats` always fills `group.eras/moments` and every member's `eras/moments` (arrays, never undefined).
  - Code: `src/stats/eras.ts` (weekly features → exact DP split into 2-4 eras ≥ 4 weeks, BIC-style choice of k, traits vs the entity's own year, log-odds `topWord` excluding names/stopwords/swears/laughs), `moments.ts`, `log.ts` (compact per-message record, no text), `vibeLexicon.ts` (reads `src/data/vibes.json`). Tunables are exported from `src/stats/index.ts` (`ERA_MIN_WEEKS`, `MEMBER_ERA_MIN_MESSAGES`, `NIGHT_SUMMIT_MIN`, ...).
  - 130 stats tests; cost +15-80 ms on 40k messages.
  - **Perf-test margin is thin:** the 40k stats perf test reads 806-848 ms against its 1000 ms limit when the whole suite runs in parallel. Rerun before assuming a regression.

### Done in the follow-up session (2026-12-08, branch `claude/finish-handoff-dec8`)
- **H1 (done).** The rules AI runs once, in the pipeline worker: `buildWrapped` returns `rulesAi` (`BuildResult.rulesAi`, `timings.rulesMs`); the worker loads the song catalogue with `src/ai/load.ts`; `runAiWith` takes it as `opts.fallback`; App no longer calls `computeFallbackAi`. `sampleVibeEvidence` uses a token index (single words + phrases bucketed by first token); `sampleVibeEvidenceNaive` is kept only for the equivalence test (`src/ai/vibe.test.ts`). Desktop Node, 40k messages: rules AI 25 members 1.3 s → ~0.3 s, 150 members 2.4 s → ~0.7 s, now off the main thread (`src/app/__tests__/rulesPerf.test.ts`). The worker comment is fixed, and model auto-start waits for a tap when `navigator.deviceMemory` ≤ 4.
  - Side effect: the song chunks are bundled twice (pipeline worker + main thread). The main thread loads its copy only when the model runs (to hand songs to the AI worker), so about +200 KB gzip next to the 118 MB model. Fix later by fetching songs as JSON assets if it matters.
- **Era and moment cards (done).** `src/ui/story/moments.ts` (copy: deterministic variant picks, title-cased `{word}`, `{group}` = "the group"/"the chat"), `src/ui/story/cards/moments.tsx` (`ErasCard`, `MomentCard1-3`; the big stamp shows the date, time or count, whichever the headline doesn't already say), and `CardSpec.when` + `storyCards(ctx)` in `registry.ts` drop cards with no data (short chats, old saved files). Up to 3 moment cards, 2 when there is an eras card; priority lists in `moments.ts`. The DM story gets the eras card only. Removed cards: member volume/rank/activity/streak/habits (count + rank moved into the intro) and group activity. Demo: member story 13 cards, group 14. One copy line fixed in `moments.json` ("the best {group} has ever been").
- **Demo chat** is now a made-up American group ("Taco Tuesday Crew", US M/D/YY format, a US phone number for masking/merge) with seasons so the eras and moments show; the DM demo is Jake & Emma. The owner asked for American names. Parser fixtures still use the old names; that is fine.
- **README** written with screenshots in `docs/screenshots/` (from the demo, made-up names). Regenerate the raw shots with `scripts/screenshots/capture.mjs` against `npm run preview` (Playwright + Chrome) and compose by hand.
- **Verified:** `npx tsc -b` clean, `npx vitest run` 501 passed / 4 skipped (34 files), `npm run build` OK. Headless Chrome on `npm run preview` (production headers): both workers ran, the group story played 14 cards and the member story 13, and share exported a 1080x1920 PNG.
  - Not verified here: the real model (Hugging Face is blocked from the cloud sandbox, so `npm run fetch-model` failed and the run used the rules fallback). Run the model check locally.
  - Known console noise: html-to-image tries to set a `<base>` while exporting a card and the CSP (`base-uri 'none'`) blocks it. The export still renders correctly (fonts are embedded via `fontEmbedCSS`). Harmless, but it shows as CSP errors in the console.
  - `/favicon.ico` 404 still (no favicon).

### Done 2026-12-08 ~20:00 (Savage made harsher, owner request)
- **Receipts card** (member story, after Words): `src/ui/story/receipts.ts` ranks 14 raw metrics (swears + favourite swear, deleted, edited, chats killed, after-midnight count, median reply, times tagged, longest monologue, laughs, who you reply to most, words, caps, files, days active) by where the member stands in the group, and shows the worst 5 with a roast each. Copy: `src/data/receipts.json` (Savage crude, Mild clean). Hidden when fewer than 2 rows qualify. Tests: `src/ui/story/receipts.test.ts`. Member story is now up to 14 cards.
- **Savage vibes:** `VibeDef.savage` (optional label + description) in `vibes.json`; `sortedVibes` resolves `label`/`description` per roast level, so vibe cards and summary rows follow Savage/Mild. (This plumbing landed in the owner's commit 39dd69e; the copy and the rest are uncommitted.)
- **Titles:** +3 harsher Savage roasts per title (more profanity, sexual innuendo, God/prayer/hell jokes). Setup copy now says what Savage is.
- Verified: `npx tsc -b`, `npx vitest run` (509 passed), `npm run build`. Not checked visually: the Receipts card layout with 5 long roast lines on a small phone. Look at it in `npm run dev`; drop `RECEIPT_COUNT` to 4 if it crowds.

### Black-hole drop animation (branch `blackholedrop`, 2026-12-08, uncommitted)
- After a file is chosen on the landing page (drop, file picker, demo buttons, saved Wrapped), it falls into a black hole: the page shrinks away, space and stars fade in, the file card spirals in from where it came from (tidally locked, stretching), debris and chat bubbles swirl in, the hole gulps, collapses with a flash and shockwave, and fades into the next screen. About 2.5 s. The disk uses `--app-hot`, so it is orange in dark mode and blue in light mode.
- Code: `src/ui/screens/BlackHole.tsx` (overlay, framer-motion + CSS conic/mask, no canvas), `src/ui/screens/spiral.ts` (+ test: spiral keyframes, start offset, seeded PRNG). `Landing` gets `dropping`/`onGulp`/`onDropped` and passes the start point; `App.load`/`openWrapped` run the worker parse **in parallel** with the animation and switch screens after both finish (progress screen if the parse is slower, error cuts the animation short). Sounds: `whoosh` on drop, `impact` on gulp. Skipped entirely with `prefers-reduced-motion`.
- Only the file name is shown on the falling card; nothing new is stored or sent.
- Verified: `npx tsc -b`, `npx vitest run` (530 passed), `npm run build`; headless Chrome on `npm run preview` (390x844 dark + light, 1440x900): demo reaches setup in about 3 s, no console errors besides the known favicon 404; a junk .txt stops the animation and shows the error. Not checked on real phones (frame rate of 20 debris + 2 masked rotating disks on a low-end Android).

### TODO, in order
1. **Owner/humans:** check the real model locally (`npm run fetch-model`, then `npm run build && npm run preview`, "vibes, twins and songs ready"); test on real phones (iOS Safari share sheet, audio, mid-range Android speed, model download on mobile data); then merge and deploy (section 8).
2. Optional: silence the html-to-image `base-uri` CSP noise during export; add a favicon; tune the era copy (some savage names are crude for a demo); a demo chat with 3 eras would make nicer screenshots.

### Song matching rework (branch `musictest`, 2026-12-08, uncommitted)
- **Individual songs** (`src/ai/songs.ts`, `rules.ts`): target mood = 50% vibe tags + 50% `chatMood()` read from texting rates (laughs, emoji, caps, !!, bursts, swearing, reply speed, night share, message length), with `spreadMoods()` pushing members apart from the chat average.
- **Language detection fix**: Hinglish texters were read as mostly English (a message needed 2+ Hindi markers; "kya hua", "arre yaar" fell through to 'en', and "ok"/"lol" counted as English). `latinLanguage()` in text.ts now weighs Hindi words (`HINDI_WORDS`) against unambiguous English words, 1 Hindi word is enough, filler is ignored. Everyday Hinglish: 43% -> 92% hi; Hinglish test chats now get 28/28 Hindi songs.
- **Known vibe gap**: sad Hinglish texts ("neend nahi aa rahi") + late nights read as unhinged/chaotic in rules mode (vibes.json has few Hinglish sad words), so such people get "2 AM chaos" songs instead of sad ones.
- **Language**: `languageAffinity` is relative to the main language (main = 1) with `RELATED_LANGUAGES` credit (hi<->pa, en 0.3 for everyone); weight 0.08 -> 0.3. `text.ts` detects romanised Punjabi/Tamil/Telugu (`romanisedIndicLanguage`, 2+ marker words).
- **Group song**: no more fixed squad/party tags; `groupSignals()` (habits.ts) adds balanced / carried / busy / dead; the group profile uses its own chat mood; the group picks its song before members (`assignSongs`); group vibe now weights members by sqrt(messages) (also changes the group vibe card).
- Per-chat `seed` + `SONG_WEIGHTS.variety` (0.03) shuffles near-equal songs between chats. Scoring hot loop hoisted (150 members: 1.3 s -> 0.85 s).
- **Still limited by the catalogue**: most generated songs only carry genre-like tags (hi/ta/te "dramatic, romantic"), so personality vibes still lean on the 155 hand-picked songs, and Telugu/Punjabi chats with dry/chaotic vibes can fall back to English/Hindi songs. Fix = re-tag the catalogue (`scripts/songs/tag.mjs`, Gemini, not run yet; or tag by hand).

### Experiment: song previews (branch `musictest`, 2026-12-08, not merged)
- Song cards (`song`, `g-song`, `d-song`) autoplay the matched song's 30 s Apple preview for 15 s, with the soundtrack ducked; the card is lengthened to fit. Pause, hold, mute and card changes stop or pause it. Credit chip "Preview · Apple Music" links to the song.
- `src/ui/audio/preview.ts`: runtime iTunes Search lookup (only title + artist sent, cached in memory; `in` store, then `us`), strict match picking (`pickPreview`, tested), one shared `<audio>` unlocked in `startMusic` (App.tsx) for iOS. Story wiring in `Story.tsx`.
- **Breaks the "no requests to other origins" rule on purpose:** CSP adds `connect-src https://itunes.apple.com` and `media-src https://audio-ssl.itunes.apple.com data:`. Apple sees the user's IP and the matched song (no chat text). The header CSP also covers the workers; tightening that per worker is a follow-up if this ships.
- Sample hit rate on the catalogue: 35/40 (en 7/8, hi 8/8, pa 7/8, ta 7/8, te 6/8). Not yet tried on real phones/browsers.
- If it ships: consider resolving preview URLs at build time (stored per song) to drop the runtime `connect-src`, and update the PRD ("no audio") and the privacy copy.

### Nice to have (not started)
- Main bundle is 553 KB min / 180 KB gzip; most of it is React + framer-motion + app code. Try framer-motion `LazyMotion`.
- "Superlatives inside the group" cards ("You laughed more than 100% of this group").
- Some old Hinglish roast lines still mention "group" in passing; fine in groups, slightly odd in DMs.
- Year-first date exports (`2026-03-12`, used in Swedish/Chinese/Japanese locales) aren't supported by the parser.

## 4. Decisions made (not written anywhere else)

- **Node 20.18 locally → Vite 6 + Vitest 3** (Vite 7/8 need Node 20.19+). If you have Node 22, upgrading is possible but not required.
- **Shared contract** lives in `src/types.ts`. Modules build against it; change it deliberately and update all consumers.
- **Time convention:** timestamps are floating wall-clock `Date.UTC(...)`, so always use `getUTC*`.
- **Song catalogue source:** **Last.fm is out** (the owner considers it paid). The catalogue uses the user's Spotify Tracks dataset (`scripts/songs/data/spotify_tracks.csv`, gitignored, ask the owner; Kaggle/HF "spotify-tracks-dataset" by maharshipandya) plus a one-time **MusicBrainz + ListenBrainz** pull (free, no key). **Languages: en, hi, pa, ta, te only.** The pull runs by hand once per release; raw responses are cached in `scripts/songs/raw/` (gitignored), and `npm run songs:build` writes the committed `src/data/songs/*.json`. The app never fetches songs at runtime. The 155 hand-written starter songs live in `scripts/songs/manual.json` and always win duplicates. **Licence:** MusicBrainz tags are CC BY-NC-SA, so the app must stay non-commercial.
- **Roast boundaries.** Savage is the default; Mild is optional.
  - Savage allows profanity, Hindi gaalis, crude humour, sexual innuendo and generic God/prayer jokes. The owner asked (2026-12-08) for Savage to be harsher, close to offensive: explicit sex jokes and religion jokes aimed at the person are in.
  - Savage still has no slurs, no graphic sexual content, and nothing demeaning a specific religion, caste, ethnicity, gender identity, sexuality or disability.
  - Mild is clean and roasts only chat behaviour.
  - Hinglish lines are **gender-neutral** ("aa gaye", "karte ho"), because the templates are filled with any member's name.
- **Eras + moments** were approved by the owner as the next feature (to make it feel like Wrapped, not a chat analyzer).
- **Security headers:** a `<meta>` CSP doesn't cover Web Workers, so `vite.config.ts` also emits `dist/vercel.json` with real headers (CSP incl. `worker-src 'self'`, `frame-ancestors 'none'`, nosniff, `Referrer-Policy: no-referrer`, `Permissions-Policy` with `web-share=(self)`). `vite preview` sends the same headers. If you deploy somewhere other than Vercel, port those headers.
- **Chat size limit:** 50 MB (`MAX_CHAT_BYTES`); a 40k-message export is 3-6 MB.
- **Commits:** the owner decides when to commit/deploy. Never commit real chat exports (gitignored patterns: `*.zip`, `_chat.txt`, `WhatsApp Chat*.txt`, `/chats/`).

## 5. Architecture

### Stack
Vite 6, React 19, TypeScript 5.9, Tailwind 4, framer-motion, Vitest 3. Web Workers run the pipeline and the AI. `@huggingface/transformers` 4 (ONNX Runtime Web, WASM) runs the optional on-device model. `@zip.js/zip.js` reads zips. `html-to-image` exports cards. Fonts are self-hosted via `@fontsource`.

### Commands
| Task | Command |
|---|---|
| Install | `npm install` |
| AI model (once per checkout, ~129 MB, gitignored) | `npm run fetch-model` |
| Dev server | `npm run dev` (runs `predev`, which copies ORT wasm to `public/ort/`) |
| Tests | `npx vitest run` (the real-model tests skip without `public/models`) |
| Typecheck | `npx tsc -b` |
| Build | `npm run build` (writes `dist/` incl. `vercel.json`) |
| Preview with production headers | `npm run build && npm run preview` |
| Song catalogue | `npm run songs:pull` (network, once), then `npm run songs:build` (offline). See `scripts/songs/README.md` |
| Deploy | `npx vercel deploy dist --prod --yes --project crapped --archive=tgz` (owner account) |

### Data flow
```
File (.txt/.zip)
  └─ src/app/pipeline.ts ──► pipeline.worker.ts (Web Worker)
        readChatFile → parseChatText → (user: DD/MM?, merge/rename senders) → applySenderMap
        → selectYear (+ spam filter) → computeStats (+ titles, roasts, eras, moments) → buildAiInput
        → computeRulesAi (instant rule results, off the main thread)
  ◄── WrappedStats + AiInput + rulesAi (memory only)
  App.tsx: shows rulesAi → Picker
        └─ runAi (src/ai/client.ts) ──► src/ai/worker.ts (Web Worker, optional model)
              results replace the rule results when done; Skip / failure / timeout keep the rules
  Picker → Story (src/ui/story/Story.tsx) with storyCards(ctx) (GROUP_CARDS | DM_CARDS | memberCards(dm), minus cards with no data)
        └─ ShareButton → src/share (lazy chunk) → 1080x1920 PNG → Web Share / download
```

### File map
| Area | Path | Notes |
|---|---|---|
| Shared types | `src/types.ts` | Contract for every module. |
| Parser | `src/parser/` | `readChatFile` (zip, only the chat entry is decompressed, 50 MB guard), `clean`, `lineFormats`, `dateOrder`, `classify`, `phone` (masking), `senders` (merge map), `selectYear`, `spam`, `title`. |
| Stats | `src/stats/` | `compute.ts` (all metrics), `activity`, `text`, `mentions`, `titles` (z-score assignment + thresholds), `roast`, `format`, `constants.ts`, `eras.ts`, `moments.ts`, `log.ts`, `vibeLexicon.ts`. Word lists: `stopwords.ts`, `swears.ts`. |
| AI | `src/ai/` | `client.ts`/`client-core.ts` (main-thread runner: never rejects, 90 s stall timeout), `worker.ts`, `engine.ts`, `rules.ts` (fallback), `vibe.ts`, `twin.ts`, `songs.ts` (the single song loader + scorer: tags + mood + language), `input.ts`, `config.ts`. |
| Content | `src/data/` | `titles.json` (21 titles), `vibes.json` (8 vibes), `eras.json`, `moments.json`, `songs/<lang>.json` (generated). |
| Song scripts | `scripts/songs/` | `pull.mjs`, `build.mjs`, `lib.mjs`, `manual.json`, README. `data/` and `raw/` are gitignored. |
| App shell | `src/app/App.tsx`, `pipeline*.ts`, `wrappedFile.ts` | Screens, skin, night mode, `meId`, music, AI state, saved file. |
| Screens | `src/ui/screens/` | Landing (upload, demo group/DM), Setup (DD/MM, merge/rename, roast level, show-text toggle), Picker, ThemeToggle. |
| Story | `src/ui/story/` | `Story.tsx` (player), `kit.tsx`, `registry.ts` (card order), `types.ts` (`StoryCtx`), `cards/{group,member,dm,shared}.tsx`, `relations.ts`, `duo.ts`. |
| Share | `src/share/` | `ShareButton.tsx` (light), lazy `exportCard.tsx` (off-screen `still` render, WebGL snapshot `field.ts`, `fonts.ts`), `filename.ts`, `deliver.ts`. |
| Look | `src/ui/skins.ts`, `src/index.css`, `src/ui/shader/Field.tsx`, `src/ui/audio/` | 4 skins, one WebGL shader, procedural soundtrack = the story clock. |
| Build | `vite.config.ts` | CSP meta + `vercel.json` headers + drops the unused ORT asyncify wasm. |

### Stories
- **Group (`GROUP_CARDS`, up to 14)**: intro, totals, leaderboard, eras, up to 3 moments (2 with eras), top duo, two awards cards, words, vibe, anthem, drumroll, titles.
- **Member (`memberCards(dm)`, up to 13)**: intro (with message count + rank), eras, up to 3 moments (2 with eras), words, vibe, Text Twin, "Your people", "Where you stand", song, drumroll, title, summary. `storyCards(ctx)` drops cards without data.
- **DM (`DM_CARDS`, 12-13)**: used when exactly 2 members are left after the year filter; adds the eras card when there are eras.
- **"Which one is you?"** (`meId`) is React state only, never persisted.

### Skins, audio, shader
- Skins: Riso, Orbit, Swiss, Ember. You pick one on the picker and it's locked for the whole story. Light/dark is saved in localStorage (UI only, no chat data).
- The AudioContext clock drives card timing: cards last N bars, and manual navigation lands on beat. Mobile needs a user gesture before audio starts.

### AI model
- `Xenova/paraphrase-multilingual-MiniLM-L12-v2` (q8), served from the site's own `/models/` and `/ort/`.
- The worker sets transformers.js `remoteHost` to its own origin (a URL `localModelPath` breaks tokenizer loading in 4.x).
- The model downloads on demand after stats, shows progress and Skip, and waits for a "Get it" tap on phones, mobile data or data saver.
- Any failure falls back to the rules results.

### Saved Wrapped file
- `src/app/wrappedFile.ts` serialises stats + AI results with opaque member ids (`m0`, `m1`…). It holds no AiInput samples, no `meId`, and the first message only as the 80-grapheme card snippet (`src/ui/snippet.ts`) when "Show message text" is on.
- Import is strict: 2 MB cap, unknown keys rejected, song links must be `https://open.spotify.com/search/…`.

## 6. Phase 6 audit (2026-12-08)

The audit passed on privacy and Done-when #1, #2, #4, #5 and #6 (Hinglish vibes 8/8 correct with rules and with the real model). Done-when #3 failed for groups of 25+ (H1).

**Pipeline timings for 40k messages in desktop Node:** worker total about 0.3-0.6 s; rules AI 0.35 s for 8 members, 1.3 s for 25, 2.4 s for 150.

**Fixed:**
- H2: header CSP for workers + `vercel.json`.
- L2: unused 27 MB wasm dropped.
- L3: export code lazy.
- L4: `worker-src 'self'`.
- L5: 50 MB guard.
- L8: exports gitignored.

**Also fixed (UI agent):** M1, M2, L1, L6, L7 (see section 3). **TODO:** H1.

**Synthetic test exports:** generate them with `src/parser/__fixtures__/generate.ts`. Never use real chats.

### Final pre-release audit (2026-12-08 ~20:00, after H1 + era/moment cards): READY TO DEPLOY
Real-model browser check (headless Chrome on `npm run preview` with production headers):
- **Model:** the demo group reached "Vibes, twins and songs ready" from the real model in 28-34 s; the DM in 23 s.
- **Cards:** every card was clean (group 14, member 13, DM 13), with no raw placeholders.
- **Share:** exports were 1080x1920.
- **Network:** only same-origin GETs.
- **AI blocked:** falls back to rules in about 0.5 s with intact cards.

All six Done-when items PASS. #3 is an estimate: a 40k chat reaches the picker on a phone in about 2.4-3.6 s at 8 members, 3.3-5 s at 25, and 4.9-7.3 s at 150.

Open, non-blocking:
- **M-1:** real-phone check (model on mobile data, iOS share sheet, audio, Android speed).
- **L-1:** html-to-image triggers `base-uri 'none'` CSP console noise during export. Harmless; `base-uri 'self'` in `vite.config.ts` would silence it.
- **L-2:** no favicon.
- **L-3:** song chunks are bundled for both the pipeline worker and the main thread (about 415 KB gzip fetched in total); serve them as shared JSON assets.
- **L-4:** the American demo shows Hinglish era/moment copy (e.g. `eras.json:64`, `moments.json:91`); consider choosing copy by chat language, or a Hinglish demo.
- **L-5:** README picker screenshot shows the rules label (fine for demo shots).

## 7. Working with the agents

Specialist agent definitions are in `.claude/agents/`. Use them through Claude Code's Agent tool, with one agent per area:
- `parser-engineer`: `src/parser`
- `stats-engine`: `src/stats`
- `roast-writer`: `src/data` content and word lists; has no Bash, so validate its JSON with node
- `ai-worker`: `src/ai`, song scripts
- `story-ui`: `src/ui`, `src/app`
- `share-cards`: `src/share`
- `privacy-perf-auditor`: read-only

Tips that saved time:
- Give each agent the exact files it owns, tell it what others are editing at the same time, and forbid `npm install` while agents run in parallel.
- To save usage, set `model: sonnet` in an agent's frontmatter for mechanical work (content, scripts, audits).
- After each agent finishes, run `npx tsc -b && npx vitest run` yourself.
- **Update this file's section 3 whenever a task finishes.**

## 8. Deploys and rollback

**Production is now https://crapped.vercel.app** (Vercel project `crapped`, account `megautam18`, the owner's). It was first deployed 2026-12-08 from branch `handoff-dec8` @ `f24ada1`: everything through the final audit plus the "roasts change" commit (receipts cards). Verified live:
- the CSP and security headers arrive as HTTP headers, including on the worker scripts;
- the model (118 MB) and ORT are served from the site with a 7-day cache;
- `vercel.json` is not publicly served;
- the site is public (no deployment protection).

Redeploy (logged in to the owner's account): `npm run build && npx vercel deploy dist --prod --yes --project crapped --archive=tgz`.

Older history on the teammate's account (project `chat-wrapped-2026`, https://chat-wrapped-2026.vercel.app, now an older build). Deploys are CLI uploads of the built `dist/` (no git integration). Production history (newest last): `gk9bbl231` (first build with the AI model), `ds4dd756q` (+ spam filter), `7i6sj6ll6` (+ saved file, tap-to-start on phones), `a45f53dpl` (+ save checks its own file). Roll back with `npx vercel rollback <deployment-url>`, or use the dashboard → Promote to Production. **Don't deploy while section 3 has IN FLIGHT items unverified.** A fresh deploy also needs `public/models` (run `npm run fetch-model`).

## 9. Git state

- `main`: Build 1 + PR #1 (teammate's UI/AI).
- `handoff-dec8`: share cards, content, audit fixes, eras/moments data, song catalogue.
- `claude/finish-handoff-dec8` (on the fork `ItIsNotKeshav/crapped`, PR into `megautam18/crapped:handoff-dec8`): H1, era/moment cards, American demo, README + screenshots. Claude has no push access to `megautam18/crapped`; it pushes to the fork.

## 10. If the last session was cut off

1. `git status` and `npx tsc -b` show what's half-done.
2. For each IN FLIGHT row in section 3, run its check. If it fails, re-dispatch that row's agent with: "finish <task>; your previous run was cut off; read the existing files first".
3. Songs: if `src/data/songs/*.json` is missing, the app has **no songs** (the starter list moved to `scripts/songs/manual.json`). Run `npm run songs:build`, which works offline from the cached `raw/` and the CSV. Without the CSV, ask the owner for it, or temporarily copy `scripts/songs/manual.json` to `src/data/songs/manual.json`.

## 11. Gotchas

- The Write/Edit tools and bash heredocs in Claude Code on Windows turn `\uXXXX` into literal invisible characters and `\\` into `\`. Use `\u{XXXX}` with the regex `u` flag and keep sources ASCII.
- Background tabs throttle `requestAnimationFrame`, and the story clock stalls with it, so test with the tab in front.
- Editing `main.tsx` reloads the page in dev and kills in-progress runs.
- The perf tests can fail under heavy CPU load; rerun before assuming a regression.
- GLSL: don't name a local variable the same as a function (`glow` vs `bloom()`).
- On iOS the share sheet needs the tap's user activation, so the export chunk is prefetched when a story opens.
