# History

## 0.2.0 — 2026-12-02
- Ported the TUI sidebar to the OpenCode V2 TUI API (`@opencode/plugin/tui`):
  `Plugin.define({ id, setup })` + `context.ui.slot({ append: "sidebar.content" })` (#12).
- Theme via V2 tokens (`hue.accent[500]`, `text.muted`, `text.feedback.*.base`); session messages via
  `context.data.session.message.list(sessionID)` (`.type`, not `.role`).
- `extraUsage` read from `context.options` in the V2 TUI setup.
- V2 exposes no state dir: `findGoKeys(defaultKeySources())` uses data dir, `~/.secrets` and env only.
- Inlined a minimal `ProgressBar` (OpenTUI 0.9 cells); dropped the incompatible
  `@four-bytes/opencode-plugin-lib/tui-components` import (virtual V1 OpenTUI modules).
- OpenTUI peers `>=0.8.0`, dev pinned `@opentui/core` / `@opentui/solid` 0.9.9, `solid-js` 1.9.17,
  `@opencode/theme` 2.4.3.

## 0.1.3 — 2026-11-30
- Raised minimums to match `opencode-plugin-lib` peers: `@opencode-ai/plugin` ^1.16.0, `solid-js` ^1.9.13 (#7).

## 0.1.2 — 2026-11-30
- Package description in English style (`opencode plugin:`), synced to the GitHub About field (#5).

## 0.1.1 — 2026-11-30
- Sidebar header shows a muted "resets in" label flush right above the reset countdowns (#3).

## 0.1.0 — 2026-11-30
- Initial release: OpenCode Go usage meter in the TUI sidebar (5h / weekly / monthly bars with reset
  countdowns) and `go_usage` tool for agents (#1).
