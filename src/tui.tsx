/** @jsxImportSource @opentui/solid */
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { createEffect, createMemo, createSignal, For, onMount, Show } from "solid-js";
import type { TuiPlugin, TuiPluginApi, TuiPluginModule } from "@opencode-ai/plugin/tui";
import { ProgressBar, statusThemeFromOpencode } from "@four-bytes/opencode-plugin-lib/tui-components";
import { defaultKeySources, findGoKeys } from "./key-resolver.js";
import { fetchUsageWithKeys, formatError, meterRows, type MeterRow, type UsageResult } from "./usage.js";

const MIN_REFRESH_INTERVAL_MS = 30_000;
const SIDEBAR_ORDER = 56;
const BAR_WIDTH = 12;

function GoView(props: { api: TuiPluginApi; session_id?: string; extraUsage: boolean }) {
  const theme = () => props.api.theme.current;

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
      keys = findGoKeys(defaultKeySources(props.api.state?.path?.state));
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

  const lastMsg = createMemo(() => {
    if (!props.session_id) return null;
    const msgs = props.api.state?.session?.messages(props.session_id);
    return msgs?.[msgs.length - 1];
  });

  createEffect(() => {
    const last = lastMsg();
    if (last?.role === "assistant") throttledFetch();
  });

  onMount(() => {
    lastFetch = Date.now();
    void fetchNow();
  });

  // Lib maps the opencode theme to hex (ok=success, warn=warning, error=error, track=backgroundElement);
  // the bar picks a readable black/white label on it.
  const colors = createMemo(() => statusThemeFromOpencode(theme()));
  const TONE_KEY = { success: "ok", warning: "warn", error: "error" } as const;
  const toneHex = (tone: MeterRow["tone"]) => colors()[TONE_KEY[tone]];

  return (
    <box width="100%" flexDirection="column">
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text fg={theme().accent}><b>GO</b></text>
        <Show
          when={error()}
          fallback={
            <Show when={rows().some((r) => r.resetIn)}>
              <text fg={theme().textMuted}>resets in</text>
            </Show>
          }
        >
          <text fg={error() === "loading..." ? theme().textMuted : theme().error}>{error()}</text>
        </Show>
      </box>
      <For each={rows()}>
        {(row) => (
          <box flexDirection="row" justifyContent="space-between" width="100%">
            <box flexDirection="row">
              <text fg={theme().text}>{row.label.padEnd(3)}</text>
              <ProgressBar
                current={row.percent}
                total={100}
                showLabel={false}
                width="auto"
                barWidth={BAR_WIDTH}
                fillBg={toneHex(row.tone)}
                unfillBg={colors().track}
              />
            </box>
            <Show when={row.resetIn}>
              <text fg={theme().textMuted}>{row.resetIn}</text>
            </Show>
          </box>
        )}
      </For>
    </box>
  );
}

const tui: TuiPlugin = async (api, options) => {
  const extraUsage = options?.extraUsage === true;
  api.slots.register({
    order: SIDEBAR_ORDER,
    slots: {
      sidebar_content(_ctx, props) {
        return <GoView api={api} session_id={props.session_id} extraUsage={extraUsage} />;
      },
    },
  });
};

const plugin: TuiPluginModule & { id: string } = {
  id: "four-opencode-go-meter",
  tui,
};

export default plugin;
