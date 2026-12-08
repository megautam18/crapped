# Build status: WhatsApp Chat Wrapped 2026

> **Superseded by `HANDOFF.md`** (start there). This file is the older chronological build log.

Snapshot: 2026-12-07 ~20:35 (the queue below was finished 2026-12-08, see the end of this file). Spec: `PRD Wrapped 2026.md`. Agents: `.claude/agents/*.md`.

## Done (verified)
- Scaffold: Vite 6 + React 19 + TS 5.9 + Tailwind 4 + framer-motion + Vitest 3, CSP injected at build (`vite.config.ts`). Vite 6, not 8, because local Node is 20.18 (Vite 7/8 need 20.19+).
- Shared contract: `src/types.ts`. Every module builds against it. Song fields `vibe`/`mood`/`year` are optional (PRD phase 7 update).
- Phase 1 parser (`src/parser`): 152 tests green, 40k msgs in ~0.3s.
- Phase 2 stats + titles + roasts (`src/stats`): 91 tests green, 40k msgs in ~0.2s.
- `src/data/titles.json` written.
- AI model: `npm run fetch-model` → `public/models` (129 MB); `predev`/`prebuild` copy ORT → `public/ort` (both gitignored). Worker uses its own origin as transformers.js `remoteHost` (URL `localModelPath` breaks tokenizer loading in 4.x). Deployed and verified live 2026-12-08.
- Saved Wrapped file (`src/app/wrappedFile.ts`): Save file on the picker → `wrapped-2026-<chat>.json` (stats + AI results, opaque member ids, no messages); opening it on the landing page goes straight to the picker with AI ready. Strict import validation. Verified in the browser: demo → save → start over → open → story plays with model results. See `HANDOFF.md`.
- Model download waits for a "Get it" tap on phones, mobile data or data saver (`modelNeedsConsent`), unless already cached. Verified at 375x812.
- Spam filter: `src/parser/spam.ts` (>30 identical messages in a row → 1) + `SPAM_REPEAT_MAX` in stats (word/emoji repeated >30 times in one message → 1). Tests: 361 pass.

## In progress when snapshot taken (background agents)
- roast-writer: `src/data/songs.json` (~150 starter songs, well-known, Punjabi = 'pa'), `vibes.json`, and the stopword and swear lists. It has no Bash, so validate the JSON afterwards against the schemas in `src/types.ts`.
- ai-worker (phase 5, `src/ai`): runAi/computeFallbackAi/buildAiInput. Late spec change: one song loader + scorer in `src/ai` that can merge the per-language files under `src/data/songs/`, scores on tags + mood when present, embeds the vibe line only if it exists, and always generates the reason at match time.
- story-ui (phase 3, `src/app`, `src/ui`): screens, story cards, pipeline worker. Cards are built as `(ctx, still)` components in a 360x640 CardFrame plus a card registry, so phase 4 can export at pixelRatio 3.

If a session ended mid-run: check each area with `npx tsc -b` and `npx vitest run src/<area>`, then re-dispatch the matching agent to finish (it can read its existing files).

## Phase 3 UI (built 2026-12-07/08, awaiting user approval)
- Screens: `src/ui/screens` (Landing, Setup incl. DD/MM prompt + merge/rename, Picker), flow in `src/app/App.tsx`. "Try a demo chat" (`src/ui/demo.ts`, made-up Hinglish group) runs the real parser/stats/AI pipeline.
- Four skins (`src/ui/skins.ts`), each with its own display face, field shader, transition, entrance and soundtrack: Riso (halftone, Bricolage Grotesque, light + Riso Night), Orbit (light-streak rings, Unbounded, dark only), Swiss (gradient bloom on a 4-column grid, Inter Tight throughout, light + Swiss Night), Ember (misty horizon, Fraunces, dark only). The style is picked on the picker and locked for the whole story (no switcher or theme toggle inside a story). Global light/dark toggle (`ThemeToggle`) on the app screens, saved in localStorage (UI preference only, no chat data).
- "Which one is you?" on the picker (optional). The choice is React state only: never persisted, cleared on start over and on every rebuild. It adds a "Your Wrapped" play tile, YOU tags on the group leaderboard and titles, and "You" wording in DM cards.
- Member stories gained "Your people" (who you reply to / tag most, who has you as their go-to reply, top duo) and "Where you stand" (rank among eligible members on messages, laughs, after-midnight share, reply speed, words per text). Logic in `src/ui/story/relations.ts` (tested).
- Two-person chats get their own 12-card "Our Wrapped" story (`cards/dm.tsx`, `DM_CARDS`): split, who texts first / last word, activity, reply speed, late nights, signature emojis, vibe, song, duo title (rules in `src/ui/story/duo.ts`, tested), summary. Member stories in a DM drop rank, Text Twin, people and standing cards. Landing has a demo DM alongside the demo group.
- Deployed: production https://chat-wrapped-2026.vercel.app serves the latest build (2026-12-08, `assets/index-CzqX-reF.js`: 4 skins, "which one is you", DM story, Fraunces Ember) via `npx vercel deploy dist --prod --yes --project chat-wrapped-2026`. The AI model (118 MB ONNX) is live too, verified on the live site ("Vibes, twins and songs ready"), and so is the spam filter. Rollback: see `HANDOFF.md` → Deploys and rollback. Full handoff: `HANDOFF.md`; plain-English analysis explainer: `HOW_YOUR_CHAT_IS_ANALYSED.md`.
- One WebGL shader for all backgrounds, pointer-reactive: `src/ui/shader/Field.tsx`.
- Procedural soundtrack per skin + in-key card SFX: `src/ui/audio`. The AudioContext clock drives card timing (cards = N bars), progress bars and the beat pulse. Lobby bed (energy 0) plays on setup/picker.
- Cards: `src/ui/story/cards`, order/field/energy in `src/ui/story/registry.ts`, shared motion + interactions in `src/ui/story/kit.tsx`. Cards accept `still` for phase-4 export.
- `src/ai/__scratch__` probes are excluded from tsc and vitest (they need the downloaded model).
- Dev only: `npm run dev`; check CSP with `npm run build && npm run preview`.

## 2026-12-08 (after merging the teammate's PR)
- Content finished: `songs.json` has 155 starter songs (73 en, 67 hi, 13 pa, 1 ta, 1 te), all tags ≥ 10. The 10 roasts that hardcoded "the group" now use `{group}`. Validated with node.
- Phase 4 done (`src/share/**`, plus 2 lines in `Story.tsx` and 3 exports in `Field.tsx`): a share/download button on every card exports a 1080x1920 PNG via an off-screen still render, a WebGL snapshot background with a gradient fallback, and per-skin embedded fonts. Uses the Web Share API with a download fallback. Verified in headless Chrome on the production build with the CSP. 401 tests green. Not yet verified on real iOS/Android.
- Song source decision: Last.fm is out (the user says it's paid). Phase 7 uses MusicBrainz + ListenBrainz (free, no key). Languages: en, hi, pa, ta, te only. The PRD text still says Last.fm.

## Phase 6 audit (2026-12-08) and fixes
- The audit passed on privacy, and done-when items 1, 2, 4, 5 and 6 passed (Hinglish vibes 8/8 rules, 8/8 model). Item 3 failed for 25+ member groups (H1).
- Fixed:
  - H2/L4/L2 by the orchestrator: `vite.config.ts` now emits `dist/vercel.json` with the CSP, frame-ancestors, nosniff, Referrer-Policy and Permissions-Policy headers (workers need header CSP), and `preview.headers` mirrors them. `worker-src` is `'self'`, and the unused asyncify wasm is dropped.
  - L5: 50 MB chat limit.
  - L8: chat exports gitignored.
  - L3 (share agent): export code is lazy.
- In progress: M1/L6/L7 (shader fps cap, static picker tiles, pulse), M2/L1 (saved file stores a 70-char snippet; safe filename), plus eras/moments in the saved-file validator.
- Queued: H1 (rules AI into the pipeline worker, run once, keyword index) once phase 7 finishes (src/ai overlap).

## New features (user-approved 2026-12-08): "year in eras" + "moments, not metrics"
- Contract added to `src/types.ts`: Era, EraTrait, Moment, MomentKind, ErasFile, MomentsFile; optional `eras`/`moments` on MemberStats and GroupStats.
- Running: stats agent (compute eras via DP segmentation of weekly features, plus moments) and content agent (`src/data/eras.json`, `src/data/moments.json`).
- Then: the story-ui agent builds the era and moment cards and trims the plain metric cards (member story ≤ ~12 cards).

## Queue (paused 2026-12-08 ~14:25 to save usage; resume in this order)
Running when paused (let them finish, then verify each with tsc + vitest): Phase 7 catalogue (pull was in progress; `src/data/songs.json` has moved to `scripts/songs/manual.json`, so the app has NO songs until `npm run songs:build` writes `src/data/songs/*.json`), the eras/moments stats agent, and the UI audit-fix agent (incl. eras/moments in the wrappedFile validator).
1. H1: rules AI into the pipeline worker (add it to BuildResult), pass it into runAiWith instead of recomputing, and index the keywords in `src/ai/vibe.ts` (`sampleVibeEvidence`). Also fix the stale comment in `src/ai/worker.ts:31` ("on top of the CSP"), and optionally gate model auto-start on `navigator.deviceMemory`.
2. Era and moment cards (story-ui): use `src/data/eras.json` and `moments.json` (validated), title-case `{word}`, and trim the plain metric cards (member story about 12 cards).
3. Final check: `npx tsc -b`, `npx vitest run`, `npm run build`; then a browser run of `npm run preview` (it serves the production headers): both workers, model, share.
4. README and HANDOFF refresh (stale: "nothing committed", 50 MB guard, test counts).
5. User: real-phone test, then commit and deploy.

## Remaining
1. Finish the Phase 6 fixes above.
2. Phase 7 (running): `scripts/songs/pull.mjs` (MusicBrainz/ListenBrainz, raw → `scripts/songs/raw/`), `build.mjs` → `src/data/songs/{en,hi,pa,ta,te}.json`, and `songs.json` → `scripts/songs/manual.json`.
3. README with run/deploy steps (`npm run fetch-model`, `songs:pull`/`songs:build`) and screenshots.
4. Verify on real devices: share sheet, audio, phone performance.

## Gotchas
- Write/Edit tools and bash heredocs here turn `\uXXXX` into literal invisible chars and `\\` into `\`. Use `\u{XXXX}` with the regex `u` flag, and keep sources ASCII.
- Timestamps are floating wall-clock (`Date.UTC`); always use `getUTC*`.
- Work is committed on branches (see HANDOFF.md section 9).

## 2026-12-08 evening: queue items 1-4 done (branch `claude/finish-handoff-dec8`)
- 1 H1: rules AI computed once in the pipeline worker (`BuildResult.rulesAi`) and passed to `runAiWith` as `fallback`; keyword index in `sampleVibeEvidence`; 150 members 2.4 s → ~0.7 s, off the main thread; deviceMemory ≤ 4 asks before the model download; worker comment fixed.
- 2 Era and moment cards built; member story ~13 cards, group 14; plain metric cards folded into the intro and the moments.
- 3 tsc clean, 501 tests pass (4 skipped), build OK, headless Chrome run on the production preview OK (both workers, stories, 1080x1920 export). Real model not checked (Hugging Face is blocked in the cloud sandbox).
- 4 README with screenshots (`docs/screenshots/`); demo chat switched to made-up American names.
- Left: owner model check, real-phone test, merge + deploy. Details in HANDOFF.md section 3.
