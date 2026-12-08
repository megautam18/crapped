# WhatsApp Chat Wrapped 2026

Before doing anything, read `HANDOFF.md`. It has the status, the decisions made so far, the ordered TODO queue (section 3), the architecture, and how to use the specialist agents in `.claude/agents/`.

Rules that always apply:
- Privacy:
  - Chat data stays in memory.
  - No localStorage, IndexedDB, URLs or logs holding chat content.
  - No requests to other origins.
  - Never commit real chat exports.
- `src/types.ts` is the shared contract between modules. Timestamps are floating wall-clock (`Date.UTC`), so always use `getUTC*`.
- Write `\u{XXXX}` escapes (not `\uXXXX`) and keep sources ASCII: the editing tools here corrupt `\uXXXX` into invisible characters.
- Verify with `npx tsc -b && npx vitest run && npm run build`.
- When you finish a task, update `HANDOFF.md` section 3 so the next session knows.
- Commit or deploy only when the owner asks.
