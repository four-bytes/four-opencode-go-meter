/** @jsxImportSource @opentui/solid */
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { createEffect, createMemo, createSignal, onMount } from "solid-js";
import type { TuiPlugin, TuiPluginApi, TuiPluginModule } from "@opencode-ai/plugin/tui";
import { defaultKeySources, findGoKey } from "./key-resolver.js";
import {
  fetchUsage,
  formatError,
  formatShort,
  isAvailable,
  maxPercent,
  WARN_PERCENT,
  type UsageResult,
} from "./usage.js";

const MIN_REFRESH_INTERVAL_MS = 30_000;
const SIDEBAR_ORDER = 56;

function GoView(props: { api: TuiPluginApi; session_id?: string }) {
  const theme = () => props.api.theme.current;

  const [status, setStatus] = createSignal("loading...");
  const [statusColor, setStatusColor] = createSignal(theme().textMuted);

  let lastFetch = 0;

  const show = (result: UsageResult) => {
    if (result.kind !== "ok") {
      setStatus(formatError(result));
      setStatusColor(theme().error);
      return;
    }
    setStatus(formatShort(result.usage));
    if (!isAvailable(result.usage)) setStatusColor(theme().error);
    else if (maxPercent(result.usage) >= WARN_PERCENT) setStatusColor(theme().warning);
    else setStatusColor(theme().success);
  };

  const fetchNow = async () => {
    let key: string | undefined;
    try {
      key = findGoKey(defaultKeySources(props.api.state?.path?.state));
    } catch (err) {
      // unreadable key file (permissions etc.) — not the same as a missing key
      show({ kind: "key-error", code: (err as NodeJS.ErrnoException).code ?? "" });
      return;
    }
    show(await fetchUsage(key));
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

  return (
    <box width="100%" flexDirection="column">
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text fg={theme().accent}><b>GO</b></text>
        <text fg={statusColor()}>{status()}</text>
      </box>
    </box>
  );
}

const tui: TuiPlugin = async (api) => {
  api.slots.register({
    order: SIDEBAR_ORDER,
    slots: {
      sidebar_content(_ctx, props) {
        return <GoView api={api} session_id={props.session_id} />;
      },
    },
  });
};

const plugin: TuiPluginModule & { id: string } = {
  id: "four-opencode-go-meter",
  tui,
};

export default plugin;
