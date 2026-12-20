# four-opencode-go-meter — AGENTS.md

Pointer to central standards: `~/ai-shared-rules/AGENTS.md` and meta-repo `four-bytes/opencode-plugins` AGENTS.md.

## Convention
- Server entry: `src/four-opencode-go-meter.ts` (NOT `src/index.ts`) — registers the `go_usage` tool
- TUI entry: `src/tui.ts` (raw TypeScript) — sidebar row
- Shared logic: `src/usage.ts` (endpoint, parsing, formatting), `src/key-resolver.ts` (key lookup)
- npm name: `@four-bytes/four-opencode-go-meter`
- License: Apache-2.0
- ESM, Bun-targeted, strict TypeScript

## Endpoint
`GET https://opencode.ai/inference/go/v1/usage`, `Authorization: Bearer <Go key>` — official, documented at
https://opencode.ai/docs/go. Response: `usage.{rolling,weekly,monthly}.{status,percent,resetsAt}`.
401 = invalid/expired key, 403 = key without Go subscription. If the live shape drifts from this,
fix `parseUsage` and its tests first.

## Build Discipline (MANDATORY)
- ONE build step: `bun run build` → `dist/four-opencode-go-meter.js` (Bun bundle) + `dist/tui.js` (tsc)
- Gate before commit: `bunx tsc --noEmit` 0 errors, `bun test` green, `bun run build` ok
- `dist/` is gitignored, built on install (`postinstall`) and on publish

## Workflow
Issues → Branch → PR → Merge (feature workflow)

- **Console logging:** no `console.*` in plugin mode — it breaks the terminal UI. Errors go into
  the tool result / sidebar status, never thrown into the agent.
