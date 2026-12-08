<div align="center">

# Chat Wrapped

**Your group chat's year, told like a music Wrapped.**
Drop in a WhatsApp export and get a story of eras, moments, titles, roasts, a Text Twin and a theme song for everyone in the chat.
Everything runs in your browser. Your messages never leave the device.

[**Try it live**](https://chat-wrapped-2026.vercel.app) · [How your chat is analysed](HOW_YOUR_CHAT_IS_ANALYSED.md) · [Project handoff](HANDOFF.md)

![React 19](https://img.shields.io/badge/React-19-149eca?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript&logoColor=white)
![Vite 6](https://img.shields.io/badge/Vite-6-646cff?logo=vite&logoColor=white)
![Tests](https://img.shields.io/badge/tests-500%2B%20passing-2ea44f)
![No backend](https://img.shields.io/badge/backend-none-111)

<img src="docs/screenshots/hero.jpg" alt="Six story cards: the intro, a member's year in eras, the night summit moment, a vibe check, a Text Twin and everyone's titles" width="100%">

</div>

> All names and messages in these screenshots come from the built-in demo chat. They are made up.

## What you get

- **A story for the whole group**, one for **each person**, and an **"Our Wrapped"** for one-on-one chats.
- **Your year in eras.** The year splits into 2 to 4 phases where the chat changed, each with a name ("Concert Season", "The 3am Brain-Rot Era"), its top word, top emoji and who carried it.
- **Moments, not metrics.** Dated highlights such as the night nobody slept, the biggest day, the longest silence or your latest message.
- **Titles and roasts** backed by real numbers, with a Savage or a family-safe Mild setting.
- **Vibe check, Text Twin and a theme song**, from fast built-in rules or an optional on-device AI model.
- **Shareable 1080x1920 cards** through the phone's share sheet or as a download.
- **Four visual styles** (Riso, Orbit, Swiss, Ember), each with its own WebGL shader and a procedural soundtrack that sets the story's tempo.
- **A saved Wrapped file** you can post in the group: friends open it and play the story instantly, and it holds no messages.

<table>
  <tr>
    <td><img src="docs/screenshots/card-eras.jpg" alt="Your year in eras" width="100%"></td>
    <td><img src="docs/screenshots/card-moment.jpg" alt="The night summit moment" width="100%"></td>
    <td><img src="docs/screenshots/card-latest-night.jpg" alt="Your latest night" width="100%"></td>
    <td><img src="docs/screenshots/card-leaderboard.jpg" alt="Leaderboard" width="100%"></td>
  </tr>
  <tr>
    <td align="center"><sub>Year in eras</sub></td>
    <td align="center"><sub>Night summit</sub></td>
    <td align="center"><sub>Latest night</sub></td>
    <td align="center"><sub>Leaderboard</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/card-vibe.jpg" alt="Vibe check" width="100%"></td>
    <td><img src="docs/screenshots/card-twin.jpg" alt="Text Twin" width="100%"></td>
    <td><img src="docs/screenshots/card-song.jpg" alt="Your song" width="100%"></td>
    <td><img src="docs/screenshots/card-titles.jpg" alt="Everyone's titles" width="100%"></td>
  </tr>
  <tr>
    <td align="center"><sub>Vibe check</sub></td>
    <td align="center"><sub>Text Twin</sub></td>
    <td align="center"><sub>Your song</sub></td>
    <td align="center"><sub>Titles</sub></td>
  </tr>
</table>

## How it works

<img src="docs/screenshots/flow.jpg" alt="Landing page, the setup screen with people and roast level, and the picker" width="100%">

1. **Export the chat** from WhatsApp (Chat → More → Export chat → Without media) and drop the `.txt` or `.zip` on the page.
2. **Check the setup.** Merge duplicate people (a saved name and a phone number), rename anyone, pick Savage or Mild.
3. **Pick a style and press play.** Tap through the story, hold to pause, and share any card.

Android and iPhone exports in day-first and month-first formats are supported. Phone numbers are masked on every card.

## Privacy

Privacy is the core design rule.

- **No backend, no accounts, no analytics.** The site is a set of static files.
- **Chat data stays in memory**, inside Web Workers. Nothing chat-derived goes into localStorage, IndexedDB, URLs or logs.
- **No requests to other origins.** Fonts, scripts and the AI model are served from the site itself, and the Content Security Policy enforces it (`connect-src 'self'`, sent as real HTTP headers so it also covers the workers).
- **Shared cards contain no message text** unless you turn on "Show message text", which adds only a short snippet of the first message to the intro card.
- **Works with the AI blocked.** If the model can't load, the instant rule-based results are used.

<details>
<summary><b>What a shared card looks like</b> (1080x1920 PNG)</summary>
<br>
<img src="docs/screenshots/share-export.jpg" alt="An exported titles card" width="320">
</details>

## Getting started

Requires **Node 20.18 or newer**.

```bash
npm install
npm run fetch-model   # once per checkout: downloads the ~129 MB on-device model into public/models (optional)
npm run dev           # http://localhost:5173
```

Without `fetch-model` the app still works and uses the rule-based vibes, twins and songs.

| Task | Command |
|---|---|
| Dev server | `npm run dev` |
| Tests | `npm test` (the real-model tests skip without `public/models`) |
| Typecheck | `npm run typecheck` |
| Production build | `npm run build` (writes `dist/`, including `vercel.json` with the security headers) |
| Preview with production headers | `npm run build && npm run preview` |
| Song catalogue | `npm run songs:pull` (network, once per release), then `npm run songs:build` (offline). See [scripts/songs/README.md](scripts/songs/README.md) |
| README screenshots | `node scripts/screenshots/capture.mjs` against `npm run preview` (needs Playwright and Chrome) |

## Deploying

The app deploys as a static site. On Vercel:

```bash
npm run fetch-model                 # the model ships with the site
npm run build
npx vercel deploy dist --prod --yes --project chat-wrapped-2026
```

`npm run build` writes `dist/vercel.json` with the Content Security Policy and other security headers. On another host, port those headers (see `SECURITY_HEADERS` in [vite.config.ts](vite.config.ts)): a `<meta>` CSP does not apply to Web Workers.

## Under the hood

```
File (.txt / .zip)
  └─ pipeline worker: read → parse → merge people → pick the year → stats, eras, moments
                      → AI input → instant rule-based vibes, twins and songs
  └─ main thread: picker → story player (cards + shader + soundtrack) → share export
  └─ AI worker (optional): on-device multilingual model refines vibes, twins and songs
```

| Area | Where |
|---|---|
| Shared types (the contract between modules) | `src/types.ts` |
| Parser | `src/parser/` |
| Stats, titles, roasts, eras and moments | `src/stats/` |
| Vibes, Text Twin, songs (rules and model) | `src/ai/` |
| Story cards and player | `src/ui/story/` |
| Share export | `src/share/` |
| Copy and content | `src/data/` |

**Stack:** Vite 6, React 19, TypeScript 5.9, Tailwind 4, framer-motion, Vitest 3, Transformers.js (ONNX Runtime Web) running `paraphrase-multilingual-MiniLM-L12-v2`, zip.js and html-to-image.

**Performance:** stats for 40,000 messages take well under a second, and the rule-based AI for a 150-person group runs in the pipeline worker in about 0.7 s on a desktop.

## Credits

- Song catalogue built from the Spotify Tracks dataset plus a one-time [MusicBrainz](https://musicbrainz.org) and [ListenBrainz](https://listenbrainz.org) pull. MusicBrainz tags are licensed [CC BY-NC-SA](https://creativecommons.org/licenses/by-nc-sa/4.0/), so this project is non-commercial.
- Model: [Xenova/paraphrase-multilingual-MiniLM-L12-v2](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2).
- Not affiliated with WhatsApp, Meta or Spotify.
