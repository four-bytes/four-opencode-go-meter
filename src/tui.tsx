/** @jsxImportSource @opentui/solid */
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { createEffect, createMemo, createSignal, For, onMount, Show } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import type { RGBA } from "@opentui/core";
import { defaultKeySources, findGoKeys } from "./key-resolver.js";
import { fetchUsageWithKeys, formatError, meterRows, type MeterRow, type UsageResult } from "./usage.js";

const MIN_REFRESH_INTERVAL_MS = 30_000;
const BAR_WIDTH = 12;

function centerText(value: string, width: number): string {
  if (value.length >= width) return value.slice(0, width);
  const left = Math.floor((width - value.length) / 2);
  return " ".repeat(left) + value + " ".repeat(width - value.length - left);
}

/** Black or white, whichever contrasts better on `color` (simple perceived brightness). */
function readableOn(color: RGBA): string {
  const [r, g, b] = color.toInts();
  return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? "#000000" : "#ffffff";
}

/**
 * Minimal progress bar: one cell per percent step, filled in `fill` up to
 * `percent`, the rest in `track`, the percentage centred across the cells.
 */
function ProgressBar(props: { percent: number; fill: RGBA; track: RGBA }) {
  const filled = createMemo(() =>
    Math.round((Math.max(0, Math.min(100, props.percent)) / 100) * BAR_WIDTH),
  );
  const label = createMemo(() => centerText(`${props.percent.toFixed(1)}%`, BAR_WIDTH));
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
  const theme = () => props.context.theme;

  const accent = () => theme().hue.accent[500];
  const text = () => theme().text.base;
  const muted = () => theme().text.muted;
  const track = () => theme().border.base;
  const toneColor = (tone: MeterRow["tone"]) => {
    const feedback = theme().text.feedback;
    return tone === "success"
      ? feedback.success.base
      : tone === "warning"
        ? feedback.warning.base
        : feedback.error.base;
  };

  const [rows, setRows] = createSignal<MeterRow[]>([]);
  const [error, setError] = createSignal<string | undefined>("loading...");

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
        <text fg={accent()}>
          <b>GO</b>
        </text>
        <Show
          when={error()}
          fallback={
            <Show when={rows().some((r) => r.resetIn)}>
              <text fg={muted()}>resets in</text>
            </Show>
          }
        >
          <text fg={error() === "loading..." ? muted() : toneColor("error")}>{error()}</text>
        </Show>
      </box>
      <For each={rows()}>
        {(row) => (
          <box flexDirection="row" justifyContent="space-between" width="100%">
            <box flexDirection="row">
              <text fg={text()}>{row.label.padEnd(3)}</text>
              <ProgressBar percent={row.percent} fill={toneColor(row.tone)} track={track()} />
            </box>
            <Show when={row.resetIn}>
              <text fg={muted()}>{row.resetIn}</text>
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
