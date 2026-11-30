// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { tool, type Plugin } from "@opencode-ai/plugin";
import { defaultKeySources, findGoKey, type GoKeySources } from "./key-resolver.js";
import { fetchUsage, formatReport, type FetchLike, type UsageResult } from "./usage.js";

/** Resolves the key and fetches usage; never throws. */
export async function readUsage(
  fetchImpl?: FetchLike,
  sources: GoKeySources = defaultKeySources(),
): Promise<UsageResult> {
  let key: string | undefined;
  try {
    key = findGoKey(sources);
  } catch (err) {
    return { kind: "key-error", code: (err as NodeJS.ErrnoException).code ?? "" };
  }
  return fetchUsage(key, fetchImpl);
}

export const goUsageTool = tool({
  description:
    "OpenCode Go subscription usage: 5-hour, weekly and monthly limits (percent used, reset time). First line `available: yes|no|unknown`. Call before delegating to an opencode-go/* model when a limit may be near.",
  args: {},
  async execute() {
    return formatReport(await readUsage());
  },
});

const server: Plugin = async () => ({
  tool: {
    go_usage: goUsageTool,
  },
});

export default {
  id: "four-opencode-go-meter",
  server,
};
