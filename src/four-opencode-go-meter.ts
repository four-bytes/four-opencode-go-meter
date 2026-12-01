// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { tool, type Plugin } from "@opencode-ai/plugin";
import { define } from "@opencode/plugin/promise/plugin";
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

/** Reads the usage result; injectable so both tool paths stay testable without keys or network. */
export type UsageReader = () => Promise<UsageResult>;

export const PLUGIN_ID = "four-opencode-go-meter";
export const TOOL_NAME = "go_usage";

const GO_USAGE_DESCRIPTION =
  "OpenCode Go subscription usage: 5-hour, weekly and monthly limits (percent used, reset time). First line `available: yes|no|unknown`. Call before delegating to an opencode-go/* model when a limit may be near.";

/** The tool takes no arguments — one zod schema feeds both the V1 tool and the V2 JSON Schema. */
const goUsageArgs = tool.schema.object({}).strict();

/**
 * OpenCode V2 takes plain JSON Schema for a tool input. zod adds a `$schema` dialect marker, which
 * V2 does not accept inside a tool input (four-bytes/four-opencode-plugins#270), so drop it.
 */
export function toolInputSchema(): Record<string, unknown> {
  const schema = { ...tool.schema.toJSONSchema(goUsageArgs) } as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

/** One report for both API generations: V1 returns the string, V2 wraps it in `{ content }`. */
export async function renderReport(
  opts: GoMeterOptions = {},
  read: UsageReader = readUsage,
): Promise<string> {
  return formatReport(await read(), Date.now(), { extraUsage: opts.extraUsage === true });
}

export function createGoUsageTool(opts: GoMeterOptions = {}, read: UsageReader = readUsage) {
  return tool({
    description: GO_USAGE_DESCRIPTION,
    args: goUsageArgs.shape,
    async execute() {
      return renderReport(opts, read);
    },
  });
}

export const goUsageTool = createGoUsageTool();

/** V2 half: `Plugin.define({ id, setup })`, the tool registered through `ctx.tool.transform`. */
export function createV2Plugin(read: UsageReader = readUsage) {
  return define({
    id: PLUGIN_ID,
    async setup(ctx) {
      const options = ctx.options as GoMeterOptions | undefined;

      await ctx.tool.transform((editor) =>
        editor.add({
          name: TOOL_NAME,
          description: GO_USAGE_DESCRIPTION,
          input: toolInputSchema(),
          execute: async () => ({ content: await renderReport(options, read) }),
        }),
      );
    },
  });
}

/** V1 half: unchanged hook surface for OpenCode 1.x. */
const server: Plugin = async (_input, options) => ({
  tool: {
    [TOOL_NAME]: createGoUsageTool({ extraUsage: options?.extraUsage === true }),
  },
});

/**
 * One default export for both generations: OpenCode 1.x reads `server` (unchanged), V2 reads
 * `id`/`setup`. The TUI lives in the separate `./tui` entry and is untouched by either.
 */
export default {
  ...createV2Plugin(),
  server,
};
