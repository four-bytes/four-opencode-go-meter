/** @jsxImportSource @opentui/solid */
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { createEffect, createMemo, createSignal, For, onMount, Show } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import { statusThemeFromOpencode } from "@four-bytes/opencode-plugin-lib";
import { defaultKeySources, findGoKeys } from "./key-resolver.js";
import { fetchUsageWithKeys, formatError, meterRows, type MeterRow, type UsageResult } from "./usage.js";

const MIN_REFRESH_INTERVAL_MS = 30_000;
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
 * `tui-guard.test.ts` enforces that.
 */

function centerText(value: string, width: number): string {
  if (value.length >= width) return value.slice(0, width);
  const left = Math.floor((width - value.length) / 2);
  return " ".repeat(left) + value + " ".repeat(width - value.length - left);
}

/** Whole percent: `99.6` renders `99`, and a meter below 100 % never shows `100`. */
function percentLabel(percent: number): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const rounded = Math.round(clamped);
  return String(rounded === 100 && clamped < 100 ? 99 : rounded);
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

/**
 * Minimal progress bar: one cell per bar column, filled in `fill` up to
 * `percent`, the rest in `track`, the whole-number percentage centred across
 * the cells. Below 100 % the last cell stays on the track colour.
 */
function ProgressBar(props: { percent: number; fill: string; track: string }) {
  const filled = createMemo(() => {
    const pct = Math.max(0, Math.min(100, props.percent));
    const cells = Math.round((pct / 100) * BAR_WIDTH);
    return pct >= 100 ? BAR_WIDTH : Math.min(cells, BAR_WIDTH - 1);
  });
  const label = createMemo(() => centerText(percentLabel(props.percent), BAR_WIDTH));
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

function GoView(props: { context: Plugin.Context; sessionID?: string; extraUsage: boolean }) {
  // `context.theme` is not signal-backed: one resolution per mount is enough,
  // and the memo keeps the hex conversion out of the per-cell paint path.
  const statusTheme = createMemo(() => statusThemeFromOpencode(props.context.theme));
  const labelColor = () => props.context.theme.text.base;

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
      // V2 exposes no state dir on the TUI context: data dir, ~/.secrets and env only.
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

  const lastMessage = createMemo(() => {
    const sessionID = props.sessionID;
    if (!sessionID) return undefined;
    const messages = props.context.data.session.message.list(sessionID) ?? [];
    return messages[messages.length - 1];
  });

  createEffect(() => {
    if (lastMessage()?.type === "assistant") throttledFetch();
  });

  onMount(() => {
    lastFetch = Date.now();
    void fetchNow();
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

export default Plugin.define({
  id: "four-opencode-go-meter",
  setup(context) {
    const extraUsage = context.options?.extraUsage === true;
    return context.ui.slot({
      append: "sidebar.content",
      render: (input) => (
        <GoView context={context} sessionID={input.sessionID} extraUsage={extraUsage} />
      ),
    });
  },
});
