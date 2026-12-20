# History

## 0.4.0 — 2026-12-20
- Sidebar uses the shared `PercentBar` from `@four-bytes/opencode-plugin-lib/tui-components`
  instead of the local bar, with the expected-pace marker enabled. The dependency pin moves from
  `#v0.17.0` to `#v0.18.0`; one lib bundle now serves both V1 and V2 hosts from `node_modules`
  (it imports the host virtual runtime modules).
- `src/tui.ts` is raw TypeScript (the old `src/tui.tsx` is removed): it imports `{ jsx, jsxs }`
  from `@opentui/solid/jsx-runtime` and the Solid hooks from `solid-js`, with local `h`/`hs`
  helpers, so no plugin-local JSX transform or second Solid runtime is involved. The dual default
  export is unchanged: id `four-opencode-go-meter`, V1 `tui` registers `sidebar_content` once at
  order 60, V2 `setup` claims `sidebar.content` once. Rendering passes `percent`, `barWidth: 20`,
  `showLabel: false`, tone (`success|warning|error` → `ok|warn|error`), the resolved status theme
  and `pace`; the value is a separate fixed-width 3-character right-aligned column
  (`formatMeterValue`) behind the bar, outside the track, and the reset countdowns keep the
  far-right column beside the 3-char label column and the header ("GO" / error / muted "resets
  in"). The pace tick lands on the bar cell `round(pace / 100 * 20)` and stays readable on filled
  and track cells because the lib chooses a readable foreground per cell background; cell colours
  are not overridden. An in-flight guard stops overlapping fetches from overwriting newer rows;
  the V1 30 s interval still cleans up on unmount and V2 still refreshes on assistant messages.
- Pace comes from `paceFromWindow(m.resetsAt, meterWindowMs(key, m.resetsAt), now)`. Windows are
  rolling 5 h, weekly 7 d (Monday 00:00 UTC) and for monthly the actual billing-cycle month
  ending at `resetsAt` — previous anchor is the same UTC day/time one month earlier, clamped to
  the last day of that month; window = reset − anchor, invalid/missing reset time → `undefined`.
  `MeterRow` carries `pace?: number`.
- Reliability fix in `src/usage.ts`: `parsePercent` accepts a finite number or numeric string
  (optional trailing `%`) and rejects null, empty strings, booleans, objects and non-finite
  values, so `Number(null)` / `Number("")` can no longer turn into `0`; `toMeter` uses it.
  `fetchUsageWithKeys` tries keys in order: a complete `ok` result returns immediately, so a
  meter at 100 % does not look like a fall-through — a regression test with a weekly
  `rate-limited` 100 % complete first key proves the second key is not tried. A partial `ok`
  (missing meters) is remembered while later keys continue; a 403 stops and returns the
  remembered partial if any, otherwise the 403; invalid-key, unreachable, api-error and
  bad-response results continue to the next key. `isCompleteUsage` is exported.
- `src/tui-guard.test.ts` replaces the old specifier guard: it asserts `src/tui.ts` exists and
  `src/tui.tsx` does not, `PercentBar` is imported as a value from
  `@four-bytes/opencode-plugin-lib/tui-components` and rendered with `pace` and
  `showLabel: false`, `BAR_WIDTH = 20`, `VALUE_WIDTH = 3`, the separate right-aligned value
  column follows `PercentBar` and is rendered through `formatMeterValue` (whose pure helper tests
  cover `3` → `"  3"`, `14` → `" 14"`, `100` → `"100"`, `99.6` → `" 99"`), no local bar copy
  remains (`ProgressBar`, `readableOn`, `centerText`, `clampPercent`, a local `displayPercent`,
  `Array.from(label`), and the raw-TS entry imports `@opentui/solid/jsx-runtime`. `src/tui-v1.test.ts`
  imports `./tui.js`.
- Tests added/changed: `parseUsage`/`parsePercent` string and strict-rejection cases;
  `fetchUsageWithKeys` 500/unreachable fall-through, partial-then-complete, complete 100 %
  immediate return and `isCompleteUsage`; `meterWindowMs` and `meterRows` pace for rolling,
  weekly, monthly and missing/invalid reset times; dual-export tests keep passing.
- `package.json` version `0.4.0`, `./tui` export points at `dist/tui.js`; `scripts/build.ts`
  reports/checks `dist/tui.js`.

## 0.3.3 — 2026-12-08
- Restores the V1 TUI sidebar (#126). Since 0.3.0 `src/tui.tsx` exported only the V2
  `Plugin.define` form, so `tui.json` on OpenCode 1.19.6 registered no `sidebar_content` slot:
  `go_usage` worked, the sidebar stayed empty. The module now carries both halves under the same
  `id` — `setup` for V2 (`sidebar.content`), `tui: TuiPlugin` for V1 (`api.slots.register`, order
  60, `sidebar_content`) — plus the `GoHost` / `hostFromV1` theme adapter from the sibling
  fixes. `@opencode-ai/plugin/tui` is imported type-only, so it stays out of the runtime bundle.
- One view body for both hosts: V2 keeps its assistant-message refresh and 30 s throttle, V1 has
  no session/message reader and polls on mount plus a throttled 30 s interval whose timer is
  cleared in `onCleanup`. `extraUsage` still comes from the V1 plugin options and from
  `context.options` on V2.
- `README.md` no longer contradicts itself: the "Requires the OpenCode V2 TUI API" sentence now
  names the V2 half only; V1 = `opencode.json` (tool) + `tui.json` (sidebar), V2 = `cli.json`
  (both).
- New `src/tui-v1.test.ts` locks the dual export: default carries `id`/`setup`/`tui`, the V1 entry
  registers exactly one slot with `order === 60` and the key `sidebar_content`, V2 `setup` claims
  `sidebar.content` once and returns its handle.

## 0.3.2 — 2026-12-02
- Fixes the sidebar crash `Crashed in slotbar — no renderer found` (#19). Under the V2 TUI API the
  lib's components cannot be used from a plugin package: a package under `node_modules` does not
  get its `@opentui/solid` / `solid-js` specifiers rewritten by the host, so the
  `tui-components-v2` bundle imports plain `@opentui/solid/jsx-runtime` and resolves it from the
  plugin's own `node_modules`. Two instances end up loaded
  (`hostSolid.createElement !== pkgSolid.createElement`), the bundle's `RenderableContext` is not
  the host's, and `createElement` throws no renderer found. `0.3.1` fixed a real but different bug
  (the empty `<text>`); the GO row still crashed.
- Rendering moved back into `src/tui.tsx`: `ProgressBar`, `centerText`, `readableOn` and the
  header/row markup are local; the percent label reuses `displayPercent` from `usage.ts`. The
  documented 0.3.0 semantics are kept — whole
  percent without `%`, `99.6` renders `99` and a meter below 100 % never shows `100`, the last bar
  cell stays on the track colour below 100 %, `padEnd(3)` labels, the trailing reset text
  right-aligned in the muted colour.
- The label colour is back on `theme().text.base`, so the 0.3.0 deviation (host default colour) is
  gone.
- `@four-bytes/opencode-plugin-lib` is still used, but only for the pure
  `statusThemeFromOpencode(context.theme)`; the empty state is local too (the header already shows
  `loading...` or the error). A regression test reads `src/tui.tsx`, collects the module specifier
  of every import, re-export, bare import, dynamic `import()` and `require()` — quoted or a static
  template literal (``import(`…`)``) — and rejects an interpolated specifier outright, since it
  cannot be checked statically. It fails unless every lib specifier is exactly
  `@four-bytes/opencode-plugin-lib` (no `/tui-components-v2` or other subpath) and
  `statusThemeFromOpencode` is the only value taken from it — so a lib component import cannot come
  back unnoticed. Known limitation: the check is textual, so an `import()` written inside a comment
  or string literal is read as if it were code.

## 0.3.1 — 2026-12-02
- Fixes the sidebar crash on the first frame — `Crashed in slotbar — no renderer found` (#17). The
  shared `UsageMeter` emitted an empty `<text>` node for `emptyText=""`; an empty text node has no
  renderable span, so the slot bar found no renderer and the whole TUI slot stayed dead.
  `@four-bytes/opencode-plugin-lib` v0.15.1 gates the empty label on `emptyLabel().length > 0`
  (four-bytes/four-opencode-plugin-lib#91) and no longer emits the node, so the dependency pin moves
  from `#v0.15.0` to `#v0.15.1`. No plugin-side code change: `src/tui.tsx` still passes
  `emptyText=""` because the header already carries the status.

## 0.3.0 — 2026-12-02
- Sidebar renders the shared `UsageMeter` / `MeterRow` / `PercentBar` from
  `@four-bytes/opencode-plugin-lib/tui-components-v2` (plugin-lib v0.15.0) instead of the
  inlined `ProgressBar`, `centerText` and `readableOn` (#12). Their reason for existing is gone:
  the V2 subpath is bound to plain `solid-js` + `@opentui/solid` instead of the V1 host's
  virtual OpenTUI modules.
- Theme colours resolve through `statusThemeFromOpencode(context.theme)`, which covers the flat
  V1 tokens and the nested V2 ones — no hand-written `theme().text.base`, `hue.accent[500]` or
  `border.base` reads remain.
- `MeterRow` maps onto the shared `MeterItem`: `label`, `percent`, tone
  `success|warning|error` → `ok|warn|error`, `resetIn` → `trailing`. The header keeps the error
  text or a muted "resets in"; `emptyText=""` because the header already carries the status.

### Sidebar rendering changes

The shared components do not expose the hooks the inline bar had, so three user-visible details
differ from 0.2.0:

- **Percent label:** `PercentBar` renders `formatPercent()` — a whole number **without** the `%`
  sign, and `99.6` renders `99` (a meter below 100 % never shows `100`). The old inline bar
  rendered `99.6%` centred. The lib exposes no format prop to restore the old text.
- **Bar fill:** below 100 % the last cell stays in the track colour; only `percent >= 100` fills
  the whole bar. The old bar filled `round(pct / 100 * 12)` cells, i.e. all 12 at 99.6 %.
- **Label colour:** `MeterRow` renders the label without an explicit `fg`, so it inherits the
  host's default text colour. `StatusTheme` has no `text.base` token, so the old
  `theme().text.base` cannot be preserved through the shared component.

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
