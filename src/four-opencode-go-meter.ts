// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { tool, type Plugin } from "@opencode-ai/plugin";
import { defaultKeySources, findGoKeys, type GoKeySources } from "./key-resolver.js";
import { fetchUsageWithKeys, formatReport, type FetchLike, type UsageResult } from "./usage.js";

/** Resolves the key and fetches usage; never throws. */
export async function readUsage(
  fetchImpl?: FetchLike,
  sources: GoKeySources = defaultKeySources(),
): Promise<UsageResult> {
  let keys: string[];
  try {
    keys = findGoKeys(sources);
  } catch (err) {
    return { kind: "key-error", code: (err as NodeJS.ErrnoException).code ?? "" };
  }
  return fetchUsageWithKeys(keys, fetchImpl);
}

export interface GoMeterOptions {
  /** Go account has extra usage enabled (`"extraUsage": true` in the plugin options). */
  extraUsage?: boolean;
}

export function createGoUsageTool(opts: GoMeterOptions = {}) {
  return tool({
    description:
      "OpenCode Go subscription usage: 5-hour, weekly and monthly limits (percent used, reset time). First line `available: yes|no|unknown`. Call before delegating to an opencode-go/* model when a limit may be near.",
    args: {},
    async execute() {
      return formatReport(await readUsage(), Date.now(), { extraUsage: opts.extraUsage === true });
    },
  });
}

export const goUsageTool = createGoUsageTool();

const server: Plugin = async (_input, options) => ({
  tool: {
    go_usage: createGoUsageTool({ extraUsage: options?.extraUsage === true }),
  },
});

export default {
  id: "four-opencode-go-meter",
  server,
};
