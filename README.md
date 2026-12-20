# @four-bytes/four-opencode-go-meter

> OpenCode Go usage in the opencode TUI sidebar, plus a `go_usage` tool so agents can check availability before they delegate.

[![license](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)
[![bun](https://img.shields.io/badge/runtime-bun-orange)](https://bun.sh)

## Why?

OpenCode Go has three limits: a rolling 5-hour window, a weekly limit and a monthly allowance. Once one is used up, every `opencode-go/*` model returns errors until it resets. This plugin reads the [official usage endpoint](https://opencode.ai/docs/go) and shows all three, so you see the limit coming and an orchestrating agent can route around it.

## Quickstart

OpenCode V2 loads both parts (server tool + TUI sidebar) from one entry:

```jsonc
// ~/.config/opencode/cli.json
{ "plugins": ["/home/user/four-opencode-go-meter"] }
```

OpenCode V1:

```jsonc
// ~/.config/opencode/opencode.json — server part (go_usage tool)
{ "plugin": ["/home/user/four-opencode-go-meter/"] }

// ~/.config/opencode/tui.json — TUI part (sidebar, V1 TUI API)
{ "plugin": ["/home/user/four-opencode-go-meter"] }
```

Restart opencode.

## TUI Sidebar

```
GO                                resets in
5h  ██████░░░░░░░░░░░░░░  30        2h 10m
wk  ██░░░░░░░░░░░░░░░░░░  12         3d 4h
mo  ████████░░░░░░░░░░░░  41           12d
```

One row per limit, rendered in `src/tui.ts` (raw TypeScript without JSX) with the shared
`PercentBar` from `@four-bytes/opencode-plugin-lib/tui-components`. The lib bundle serves both V1
and V2 hosts from `node_modules` — it imports the host's virtual runtime modules — so the plugin
imports it directly instead of carrying a local bar (see the `0.16.0` and `0.18.0` entries in
[HISTORY.md](HISTORY.md)). The theme comes from `statusThemeFromOpencode(theme)`. The bar cells
are background-coloured, so only the value, the label and the pace tick show up as text in the
sidebar.

The bar is 20 cells wide and rendered with `showLabel: false`: the percent value is a separate
fixed-width 3-character column (`formatMeterValue`, right-aligned) behind the bar, outside the
track, and the reset countdown keeps the far-right column. The value is a whole number without a
`%` sign (`99.6` shows as `99`, and a meter below 100 % never shows `100`); the last bar cell
stays on the track colour until `percent >= 100`. An expected-pace tick (`│` from `PercentBar`)
sits on the bar cell `round(pace / 100 * 20)` and stays visible on filled cells, because the lib
picks a readable foreground per cell background; we pass `pace` and do not override cell colours.
The tick only replaces a space, never a label digit.

Pace windows: rolling 5 h, weekly 7 d (resets Monday 00:00 UTC), and for monthly the actual
billing-cycle month ending at `resetsAt` (previous anchor = same UTC day/time one month earlier,
clamped to the last day of that month). Pacing is computed with the lib's `paceFromWindow`.

Colours come from the active theme: the title uses the accent, the track `border.base` and the
label `text.base`; the bar colour resolves through the same helper, which maps both the flat V1
tokens and the nested V2 ones (`text.feedback.*.base`, `text.muted`, `border.base`,
`hue.accent[500]`). The fill per meter is

- `text.feedback.success.base` — below 80 %
- `text.feedback.warning.base` — 80 % or more
- `text.feedback.error.base` — limit used up (`rate-limited`)

The sidebar is one `./tui` entry with both halves: V1 registers the `sidebar_content` slot from
`tui.json`, V2 claims `sidebar.content` from `cli.json`. The V2 half requires the OpenCode
**V2** TUI API (`@opencode/plugin/tui`); the V1 half uses the V1 TUI plugin API and needs no V2
module at runtime. The entry uses `@opentui/core` / `@opentui/solid` `>= 0.8` as peer
dependencies; the devDependencies pin `0.9.9`, the version OpenCode 2.4.3 ships.

Refreshes on start and after assistant messages (at most every 30 s) on V2; V1 has no
session/message API, so the row refreshes on mount and every 30 s (its interval is cleared on
unmount). An in-flight guard skips overlapping fetches so older results never overwrite newer
rows.

Error states: `NO KEY`, `KEY ERROR <code>` (key file exists but is unreadable), `INVALID KEY` (401, e.g. expired key), `NO GO SUBSCRIPTION` (403), `API <status>`, `BAD RESPONSE`, `unreachable`.

## Tool `go_usage`

No arguments. The first line can be checked without parsing the rest:

```
available: yes
5-hour: 30% used, ok, resets in 2h 10m
weekly: 12% used, ok, resets in 1d 11h
monthly: 40% used, ok, resets in 18d 11h
```

`available: no` when any meter reports `rate-limited` or 100 %. `available: unknown` with an `error:` line when the usage could not be read. The tool never throws.

Example rule for an orchestrator agent: *before delegating to an `opencode-go/*` agent, call `go_usage`; on `available: no`, use the non-Go fallback agent.*

## Options

| Option | Default | Effect |
|---|---|---|
| `extraUsage` | `false` | Set to `true` when extra usage is enabled on the Go account. An exhausted limit then keeps `available: yes` (with an `extra usage: active` line) and its bar turns `warning` instead of `error`. The usage endpoint does not report this setting, so it has to be configured. |

```jsonc
// opencode.json and tui.json (V1)
{ "plugin": [["/home/user/four-opencode-go-meter/", { "extraUsage": true }]] }

// cli.json (V2)
{ "plugins": [{ "package": "/home/user/four-opencode-go-meter", "options": { "extraUsage": true } }] }
```

## Configuration

The Go API key is taken from the first source that has one:

1. `auth.json` in the opencode data dir, entry `opencode-go`, then `opencode` (a new console key may land there) — `$XDG_DATA_HOME/opencode/auth.json`, default `~/.local/share/opencode/auth.json` (written by `opencode auth login` → OpenCode Go)
2. `~/.secrets/opencode-go-key` (plain text file)
3. Environment variable `OPENCODE_GO_API_KEY`, then `OPENCODE_API_KEY`

All found keys are tried in this order. A complete `ok` result returns immediately (a meter at
100 % does not trigger a retry with another key); a partial `ok` missing a meter is remembered
while later keys are tried; a 403 is final and returns the remembered partial if any, otherwise
the 403; an invalid, unreachable, malformed or transient key falls through to the next one. A
malformed `auth.json` is skipped. Older OpenCode 1.x TUI hosts also exposed a state dir, where
`auth.json` could live as a fallback; the V2 TUI context exposes no state path, so neither the
sidebar nor the `go_usage` tool passes one. `key-resolver.ts` still accepts a `stateDir` for
other callers. Expired keys are not renewed by signing in again — create a new key in the
OpenCode console.

## Dependencies

### Dependency: `@four-bytes/opencode-plugin-lib`

This library is **not published to npm** (the registry returns `404`). It is
consumed straight from GitHub, pinned to a tag:

```json
"@four-bytes/opencode-plugin-lib": "github:four-bytes/four-opencode-plugin-lib#v0.18.0"
```

Installing this package therefore requires **read access to the
`four-bytes/four-opencode-plugin-lib` repository** — a public repo needs no
credentials, but a private one requires a configured GitHub token for Bun to
resolve the dependency.

The pinned tag is treated as **immutable**: never move or delete the tag a
release pins — the current pin is `v0.18.0`. Consumers pin that exact tag, so
re-tagging or removing it breaks their lockfiles and makes installs
non-reproducible. `bun.lock` also records the commit the tag resolved to, so an
install that reaches the same tag at a different commit will not match the
lockfile. To upgrade, bump the pin in `package.json` and regenerate `bun.lock`
(`bun install`), then commit both files together.

## Development

```bash
bun install
bun run build
bunx tsc --noEmit
bun test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
