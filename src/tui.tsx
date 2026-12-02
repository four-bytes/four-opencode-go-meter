/** @jsxImportSource @opentui/solid */
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { createEffect, createMemo, createSignal, onMount } from "solid-js";
import { Plugin } from "@opencode/plugin/tui";
import {
  statusThemeFromOpencode,
  UsageMeter,
  type MeterItem,
  type MeterTone,
} from "@four-bytes/opencode-plugin-lib/tui-components-v2";
import { defaultKeySources, findGoKeys } from "./key-resolver.js";
import { fetchUsageWithKeys, formatError, meterRows, type MeterRow, type UsageResult } from "./usage.js";

const MIN_REFRESH_INTERVAL_MS = 30_000;
const BAR_WIDTH = 12;
const LABEL_WIDTH = 3;
/** Placeholder status text until the first fetch settles. */
const LOADING = "loading...";

/** `MeterRow.tone` (our view model) → the shared components' `MeterTone`. */
const TONE: Record<MeterRow["tone"], MeterTone> = {
  success: "ok",
  warning: "warn",
  error: "error",
};

function toMeterItem(row: MeterRow): MeterItem {
  return {
    label: row.label,
    percent: row.percent,
    tone: TONE[row.tone],
    trailing: row.resetIn,
  };
}

function GoView(props: { context: Plugin.Context; sessionID?: string; extraUsage: boolean }) {
  // `context.theme` is not signal-backed: one resolution per mount is enough,
  // and the memo keeps the hex conversion out of the per-cell paint path.
  const theme = createMemo(() => statusThemeFromOpencode(props.context.theme));

  const [rows, setRows] = createSignal<MeterRow[]>([]);
  const [error, setError] = createSignal<string | undefined>(LOADING);
  const items = createMemo(() => rows().map(toMeterItem));

  /** Header right side: the failure text, else "resets in" when we show countdowns. */
  const status = createMemo(() => {
    const failure = error();
    if (failure) return failure;
    return rows().some((row) => row.resetIn) ? "resets in" : undefined;
  });

  /** "loading..." is not a failure yet, so only settled errors are red. */
  const statusTone = createMemo<"muted" | MeterTone>(() => {
    const failure = error();
    return failure && failure !== LOADING ? "error" : "muted";
  });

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
    <UsageMeter
      title="GO"
      items={items}
      status={status()}
      statusTone={statusTone()}
      theme={theme()}
      barWidth={BAR_WIDTH}
      labelWidth={LABEL_WIDTH}
      // the header already carries the failure text — no "no data" line under it
      emptyText=""
    />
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
