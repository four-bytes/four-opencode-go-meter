// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { jsx, jsxs } from "@opentui/solid/jsx-runtime";
// Type-only: the V1 TUI module must stay out of the runtime bundle. Only the
// V2 `Plugin` below is a value import.
import type { TuiPlugin, TuiPluginApi, TuiThemeCurrent } from "@opencode-ai/plugin/tui";
import { Plugin } from "@opencode/plugin/tui";
import { statusThemeFromOpencode, toHexColor } from "@four-bytes/opencode-plugin-lib";
import type {
  OpencodeColor,
  OpencodeThemeColors,
  StatusTheme,
} from "@four-bytes/opencode-plugin-lib";
import { PercentBar } from "@four-bytes/opencode-plugin-lib/tui-components";
import type { MeterTone } from "@four-bytes/opencode-plugin-lib/tui-components";
import { defaultKeySources, findGoKeys } from "./key-resolver.js";
import {
  displayPercent,
  fetchUsageWithKeys,
  formatError,
  meterRows,
  type MeterRow,
  type UsageResult,
} from "./usage.js";

const MIN_REFRESH_INTERVAL_MS = 30_000;
const SIDEBAR_ORDER = 60;
const BAR_WIDTH = 20;
const LABEL_WIDTH = 3;
const VALUE_WIDTH = 3;
/** Placeholder status text until the first fetch settles. */
const LOADING = "loading...";

/** Right-aligned fixed-width percent column shown outside the bar. */
export function formatMeterValue(percent: number): string {
  return String(displayPercent(percent)).padStart(VALUE_WIDTH);
}

// Raw TypeScript entry: the host resolves the Solid jsx runtime for plugin
// packages, so the runtime is called explicitly instead of through JSX.
const h = jsx as unknown as (type: unknown, props?: Record<string, unknown>) => unknown;
const hs = jsxs as unknown as (type: unknown, props?: Record<string, unknown>) => unknown;

const TONE: Record<MeterRow["tone"], MeterTone> = {
  success: "ok",
  warning: "warn",
  error: "error",
};

// The shared `PercentBar` from `@four-bytes/opencode-plugin-lib/tui-components`
// is one bundle for both hosts (it imports the host's virtual runtime modules),
// with the expected-pace marker supplied by the view model.

// ── Host adapter ───────────────────────────────────────────
//
// Either host's theme surface: V1 `api.theme.current` (flat @opentui RGBA
// tokens) or V2 `context.theme` (`@opencode/theme` `ResolvedTheme`, nested
// tokens). plugin-lib's `statusThemeFromOpencode` resolves flat first and
// nested second, so no per-host colour mapping lives in this file. The label
// colour is the one place with different shapes (`text` vs `text.base`), so the
// adapter carries it resolved.
//
// The library maps `track` to `backgroundElement` (V1) or `border.base` (V2),
// which on the default dark V1 theme is #1e1e1e against a #141414 sidebar —
// too close to tell apart. Resolve a clearly distinct track from the host's
// pane/border tokens instead, falling back to a fixed grey when the theme does
// not provide one.

export type GoHost = {
  readonly theme: OpencodeThemeColors | TuiThemeCurrent;
  /** Row label colour: V1 flat `text` (`RGBA`), V2 `text.base` (hex). */
  readonly label: string | TuiThemeCurrent["text"];
};

/** Fixed grey-ish track when no theme token stands out from the pane. */
const FALLBACK_TRACKS = ["#3c3c3c", "#5a5a5a", "#242424"] as const;
/** Minimum WCAG relative-luminance difference against the pane background. */
const MIN_TRACK_LUMINANCE_DELTA = 0.02;

// Candidate order: V1 flat border tokens, then V2 nested border/raised tokens.
const TRACK_CANDIDATES: readonly (readonly string[])[] = [
  ["border"],
  ["border", "base"],
  ["borderSubtle"],
  ["background", "raised", "max"],
  ["backgroundElement"],
  ["background", "raised", "high"],
];

// Pane colour the sidebar sits on: V1 backgroundPanel → background,
// V2 background.raised.base → background.base.
const PANE_BACKGROUND_PATHS: readonly (readonly string[])[] = [
  ["backgroundPanel"],
  ["background", "raised", "base"],
  ["background"],
  ["background", "base"],
];

const BASE_BACKGROUND_PATHS: readonly (readonly string[])[] = [
  ["background"],
  ["background", "base"],
];

type ThemeNode = Record<string, unknown>;

function isThemeNode(value: unknown): value is ThemeNode {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tokenAt(root: unknown, path: readonly string[]): unknown {
  let current = root;
  for (const key of path) {
    if (!isThemeNode(current)) return undefined;
    current = current[key];
  }
  return current;
}

function hexAt(root: unknown, path: readonly string[]): string {
  const raw = tokenAt(root, path);
  if (raw === undefined || raw === null) return "";
  return toHexColor(raw as OpencodeColor, "");
}

function firstHexAt(root: unknown, paths: readonly (readonly string[])[]): string {
  for (const path of paths) {
    const hex = hexAt(root, path);
    if (hex) return hex;
  }
  return "";
}

function normalizeHex(hex: string): string {
  const value = hex.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(value);
  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  }
  return /^#[0-9a-f]{6}$/.test(value) ? value : "";
}

// WCAG relative luminance (sRGB), 0 (black) … 1 (white).
function luminance(hex: string): number | undefined {
  const value = normalizeHex(hex);
  if (!value) return undefined;
  const linear = (start: number) => {
    const channel = Number.parseInt(value.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

function resolveTrack(theme: unknown): string {
  const pane = normalizeHex(firstHexAt(theme, PANE_BACKGROUND_PATHS));
  const base = normalizeHex(firstHexAt(theme, BASE_BACKGROUND_PATHS));
  const reference = pane || base;
  const referenceLuminance = reference ? luminance(reference) : undefined;

  for (const path of TRACK_CANDIDATES) {
    const candidate = hexAt(theme, path);
    const normalized = normalizeHex(candidate);
    if (!normalized) continue;
    if (normalized === pane || normalized === base) continue;
    const candidateLuminance = luminance(normalized);
    if (candidateLuminance === undefined) continue;
    if (
      referenceLuminance === undefined ||
      Math.abs(candidateLuminance - referenceLuminance) >= MIN_TRACK_LUMINANCE_DELTA
    ) {
      return candidate;
    }
  }

  for (const fallback of FALLBACK_TRACKS) {
    if (fallback !== pane && fallback !== base) return fallback;
  }
  return FALLBACK_TRACKS[0];
}

/** Theme for the view, whichever host supplied it. */
export function resolveStatusTheme(host: GoHost): Required<StatusTheme> {
  // The cast is the one place where the two token shapes meet; mirroring the
  // library's token table here would duplicate it.
  const base = statusThemeFromOpencode(host.theme as OpencodeThemeColors);
  return { ...base, track: resolveTrack(host.theme) };
}

/** V1 host surface → the normalised one. */
export function hostFromV1(api: TuiPluginApi): GoHost {
  return { theme: api.theme.current, label: api.theme.current.text };
}

// ── View component ─────────────────────────────────────────

interface GoViewProps {
  host: GoHost;
  extraUsage: boolean;
  /** V2 only: reader for the newest message of the slot's session. */
  lastMessage?: () => { type?: string } | undefined;
}

function GoView(props: GoViewProps) {
  // Neither host's theme is signal-backed: one resolution per mount is enough,
  // and the memo keeps the hex conversion out of the per-cell paint path.
  const statusTheme = createMemo(() => resolveStatusTheme(props.host));
  const labelColor = () => props.host.label;

  const [rows, setRows] = createSignal<MeterRow[]>([]);
  const [error, setError] = createSignal<string | undefined>(LOADING);

  let lastFetch = 0;
  let inFlight = false;

  const show = (result: UsageResult) => {
    if (result.kind !== "ok") {
      setRows([]);
      setError(formatError(result));
      return;
    }
    setError(undefined);
    setRows(meterRows(result.usage, Date.now(), props.extraUsage));
  };

  const fetchNow = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      let keys: string[];
      try {
        // Neither host's TUI surface is used for a state dir: data dir, ~/.secrets and env only.
        keys = findGoKeys(defaultKeySources());
      } catch (err) {
        // unreadable key file (permissions etc.) — not the same as a missing key
        show({ kind: "key-error", code: (err as NodeJS.ErrnoException).code ?? "" });
        return;
      }
      show(await fetchUsageWithKeys(keys));
    } finally {
      inFlight = false;
    }
  };

  const throttledFetch = () => {
    const now = Date.now();
    if (now - lastFetch < MIN_REFRESH_INTERVAL_MS) return;
    lastFetch = now;
    void fetchNow();
  };

  const lastMessage = createMemo(() => props.lastMessage?.());

  createEffect(() => {
    if (lastMessage()?.type === "assistant") throttledFetch();
  });

  onMount(() => {
    lastFetch = Date.now();
    void fetchNow();
    // V1 supplies no session/message reader, so the view polls there. V2 passes
    // `lastMessage` and refreshes on assistant messages instead — no interval,
    // same behaviour as before.
    if (props.lastMessage) return;
    const timer = setInterval(throttledFetch, MIN_REFRESH_INTERVAL_MS);
    // `onMount`'s return value is not a cleanup in Solid; register it
    // explicitly or the interval outlives a disposed slot.
    onCleanup(() => clearInterval(timer));
  });

  return hs("box", {
    width: "100%",
    flexDirection: "column",
    get children() {
      return [
        hs("box", {
          flexDirection: "row",
          justifyContent: "space-between",
          width: "100%",
          get children() {
            return [
              h("text", {
                get fg() {
                  return statusTheme().accent;
                },
                get children() {
                  return h("b", { children: "GO" });
                },
              }),
              h(Show, {
                get when() {
                  return error();
                },
                get fallback() {
                  return h(Show, {
                    get when() {
                      return rows().some((row) => row.resetIn);
                    },
                    get children() {
                      return h("text", {
                        get fg() {
                          return statusTheme().muted;
                        },
                        get children() {
                          return "resets in";
                        },
                      });
                    },
                  });
                },
                get children() {
                  return h("text", {
                    get fg() {
                      return error() === LOADING ? statusTheme().muted : statusTheme().error;
                    },
                    get children() {
                      return error();
                    },
                  });
                },
              }),
            ];
          },
        }),
        // While `rows()` is empty there is nothing to add: the header carries "loading..." or the error.
        h(For, {
          get each() {
            return rows();
          },
          children: (row: MeterRow) =>
            hs("box", {
              flexDirection: "row",
              justifyContent: "space-between",
              width: "100%",
              get children() {
                return [
                  hs("box", {
                    flexDirection: "row",
                    get children() {
                      return [
                        h("text", {
                          get fg() {
                            return labelColor();
                          },
                          get children() {
                            return row.label.padEnd(LABEL_WIDTH);
                          },
                        }),
                        h(PercentBar, {
                          get percent() {
                            return row.percent;
                          },
                          get barWidth() {
                            return BAR_WIDTH;
                          },
                          get showLabel() {
                            return false;
                          },
                          get tone() {
                            return TONE[row.tone];
                          },
                          get theme() {
                            return statusTheme();
                          },
                          get pace() {
                            return row.pace;
                          },
                        }),
                        h("text", {
                          get fg() {
                            return labelColor();
                          },
                          get children() {
                            return formatMeterValue(row.percent);
                          },
                        }),
                      ];
                    },
                  }),
                  h(Show, {
                    get when() {
                      return row.resetIn;
                    },
                    get children() {
                      return h("text", {
                        get fg() {
                          return statusTheme().muted;
                        },
                        get children() {
                          return row.resetIn;
                        },
                      });
                    },
                  }),
                ];
              },
            }),
        }),
      ];
    },
  });
}

// ── V1 entry ───────────────────────────────────────────────
// `api.slots.register` with the V1 slot name `sidebar_content`. The V1 TUI has
// no session/message API to hand to the view, so `GoView` polls there.

const tui: TuiPlugin = (api, options) => {
  const extraUsage = options?.extraUsage === true;
  api.slots.register({
    order: SIDEBAR_ORDER,
    slots: {
      sidebar_content: () => h(GoView, { host: hostFromV1(api), extraUsage }) as ReturnType<typeof jsx>,
    },
  });
  return Promise.resolve();
};

// ── V2 entry ───────────────────────────────────────────────
export const v2Plugin = Plugin.define({
  id: "four-opencode-go-meter",
  setup(context) {
    const extraUsage = context.options?.extraUsage === true;
    return context.ui.slot({
      append: "sidebar.content",
      render: (input) =>
        h(GoView, {
          host: { theme: context.theme, label: context.theme.text.base },
          extraUsage,
          lastMessage: () => {
            if (!input.sessionID) return undefined;
            const messages = context.data.session.message.list(input.sessionID) ?? [];
            return messages[messages.length - 1];
          },
        }) as ReturnType<typeof jsx>,
    });
  },
});

// Dual export: V2 picks `setup`, V1 picks `tui`, both under the same `id`.
export default { ...v2Plugin, tui };
export { tui };
