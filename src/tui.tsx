/** @jsxImportSource @opentui/solid */
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
// Type-only: the V1 TUI module must stay out of the runtime bundle. Only the
// V2 `Plugin` below is a value import.
import type { TuiPlugin, TuiPluginApi, TuiThemeCurrent } from "@opencode-ai/plugin/tui";
import { Plugin } from "@opencode/plugin/tui";
import { statusThemeFromOpencode } from "@four-bytes/opencode-plugin-lib";
import type { OpencodeThemeColors } from "@four-bytes/opencode-plugin-lib";
import { defaultKeySources, findGoKeys } from "./key-resolver.js";
import { clampPercent, displayPercent, fetchUsageWithKeys, formatError, meterRows, type MeterRow, type UsageResult } from "./usage.js";

const MIN_REFRESH_INTERVAL_MS = 30_000;
const SIDEBAR_ORDER = 60;
const BAR_WIDTH = 12;
const LABEL_WIDTH = 3;
/** Placeholder status text until the first fetch settles. */
const LOADING = "loading...";

/**
 * Rendering is local on purpose. A plugin package resolved from the host's
 * `node_modules` does not get its `@opentui/solid` / `solid-js` specifiers
 * rewritten by the V2 host, so the lib's V2 component bundle would bind a
 * second `@opentui/solid` instance and `createElement` finds no renderer.
 * Only the pure `statusThemeFromOpencode` helper is safe to reuse, so it comes
 * from the lib root (which imports no JSX runtime); the guard test in
 * `tui-guard.test.ts` enforces that every lib specifier is exactly the root and
 * that `statusThemeFromOpencode` is the only value taken from it.
 */

function centerText(value: string, width: number): string {
  if (value.length >= width) return value.slice(0, width);
  const left = Math.floor((width - value.length) / 2);
  return " ".repeat(left) + value + " ".repeat(width - value.length - left);
}

/** Black or white, whichever contrasts better on the `#rrggbb` cell colour. */
function readableOn(hex: string): string {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return "#ffffff";
  const value = parseInt(match[1], 16);
  const r = (value >> 16) & 0xff;
  const g = (value >> 8) & 0xff;
  const b = value & 0xff;
  return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? "#000000" : "#ffffff";
}

// ── Host adapter ───────────────────────────────────────────
//
// Either host's theme surface: V1 `api.theme.current` (flat @opentui RGBA
// tokens) or V2 `context.theme` (`@opencode/theme` `ResolvedTheme`, nested
// tokens). plugin-lib's `statusThemeFromOpencode` resolves flat first and
// nested second, so no per-host colour mapping lives in this file. The label
// colour is the one place with different shapes (`text` vs `text.base`), so the
// adapter carries it resolved.

export type GoHost = {
  readonly theme: OpencodeThemeColors | TuiThemeCurrent;
  /** Row label colour: V1 flat `text` (`RGBA`), V2 `text.base` (hex). */
  readonly label: string | TuiThemeCurrent["text"];
};

/** Theme for the view, whichever host supplied it. */
function resolveStatusTheme(host: GoHost) {
  // The cast is the one place where the two token shapes meet; mirroring the
  // library's token table here would duplicate it.
  return statusThemeFromOpencode(host.theme as OpencodeThemeColors);
}

/** V1 host surface → the normalised one. */
export function hostFromV1(api: TuiPluginApi): GoHost {
  return { theme: api.theme.current, label: api.theme.current.text };
}

// ── View component ─────────────────────────────────────────

/**
 * Minimal progress bar: one cell per bar column, filled in `fill` up to
 * `percent`, the rest in `track`, the whole-number percentage centred across
 * the cells. Below 100 % the last cell stays on the track colour.
 */
function ProgressBar(props: { percent: number; fill: string; track: string }) {
  const filled = createMemo(() => {
    const pct = clampPercent(props.percent);
    const cells = Math.round((pct / 100) * BAR_WIDTH);
    return pct >= 100 ? BAR_WIDTH : Math.min(cells, BAR_WIDTH - 1);
  });
  const label = createMemo(() => centerText(String(displayPercent(props.percent)), BAR_WIDTH));
  const fillFg = createMemo(() => readableOn(props.fill));
  const trackFg = createMemo(() => readableOn(props.track));

  return (
    <box flexDirection="row">
      <For each={Array.from(label())}>
        {(char, index) => (
          <box backgroundColor={index() < filled() ? props.fill : props.track}>
            <text fg={index() < filled() ? fillFg() : trackFg()}>{char}</text>
          </box>
        )}
      </For>
    </box>
  );
}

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

  const toneColor = (tone: MeterRow["tone"]) => {
    const theme = statusTheme();
    return tone === "success" ? theme.ok : tone === "warning" ? theme.warn : theme.error;
  };

  let lastFetch = 0;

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

  return (
    <box width="100%" flexDirection="column">
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text fg={statusTheme().accent}>
          <b>GO</b>
        </text>
        <Show
          when={error()}
          fallback={
            <Show when={rows().some((row) => row.resetIn)}>
              <text fg={statusTheme().muted}>resets in</text>
            </Show>
          }
        >
          <text fg={error() === LOADING ? statusTheme().muted : statusTheme().error}>{error()}</text>
        </Show>
      </box>
      {/* While `rows()` is empty there is nothing to add: the header carries "loading..." or the error. */}
      <For each={rows()}>
        {(row) => (
          <box flexDirection="row" justifyContent="space-between" width="100%">
            <box flexDirection="row">
              <text fg={labelColor()}>{row.label.padEnd(LABEL_WIDTH)}</text>
              <ProgressBar
                percent={row.percent}
                fill={toneColor(row.tone)}
                track={statusTheme().track}
              />
            </box>
            <Show when={row.resetIn}>
              <text fg={statusTheme().muted}>{row.resetIn}</text>
            </Show>
          </box>
        )}
      </For>
    </box>
  );
}

// ── V1 entry ───────────────────────────────────────────────
// `api.slots.register` with the V1 slot name `sidebar_content`. The V1 TUI has
// no session/message API to hand to the view, so `GoView` polls there.

const tui: TuiPlugin = (api, options) => {
  const extraUsage = options?.extraUsage === true;
  api.slots.register({
    order: SIDEBAR_ORDER,
    slots: {
      sidebar_content: () => <GoView host={hostFromV1(api)} extraUsage={extraUsage} />,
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
      render: (input) => (
        <GoView
          host={{ theme: context.theme, label: context.theme.text.base }}
          extraUsage={extraUsage}
          lastMessage={() => {
            if (!input.sessionID) return undefined;
            const messages = context.data.session.message.list(input.sessionID) ?? [];
            return messages[messages.length - 1];
          }}
        />
      ),
    });
  },
});

// Dual export: V2 picks `setup`, V1 picks `tui`, both under the same `id`.
export default { ...v2Plugin, tui };
export { tui };
