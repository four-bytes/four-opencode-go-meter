// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { describe, expect, test } from "bun:test";
import plugin, {
  createGoUsageTool,
  createV2Plugin,
  PLUGIN_ID,
  TOOL_NAME,
  toolInputSchema,
  type UsageReader,
} from "./four-opencode-go-meter.js";
import type { UsageResult } from "./usage.js";

interface RegisteredTool {
  name: string;
  description: string;
  input: unknown;
  execute: () => Promise<{ content?: string }>;
}

const noKey: UsageReader = async () => ({ kind: "no-key" });

/** Ok usage with the 5h limit used up — the only state where `extraUsage` changes the report. */
const usedUp: UsageReader = async (): Promise<UsageResult> => ({
  kind: "ok",
  usage: { rolling: { status: "ok", percent: 100 } },
});

/** Minimal V2 context/editor: records what `setup` registers. */
function v2Harness(options: Record<string, unknown> = {}) {
  const registered: RegisteredTool[] = [];
  const editor = {
    add: (definition: RegisteredTool) => void registered.push(definition),
  };
  const ctx = {
    options,
    tool: {
      transform: async (callback: (editor: unknown) => void) => {
        callback(editor);
        return { dispose: async () => {} };
      },
    },
  };
  return { registered, ctx };
}

async function runV1(read: UsageReader, extraUsage?: boolean): Promise<string> {
  const definition = createGoUsageTool({ extraUsage }, read);
  return (await definition.execute({} as never, {} as never)) as string;
}

async function runV2(read: UsageReader, extraUsage?: boolean) {
  const { registered, ctx } = v2Harness(extraUsage === undefined ? {} : { extraUsage });
  await createV2Plugin(read).setup(ctx as never);
  return registered[0].execute();
}

describe("hybrid default export (V1 + V2)", () => {
  test("carries the unchanged V1 server next to the V2 id/setup", () => {
    expect(plugin.id).toBe(PLUGIN_ID);
    expect(typeof plugin.setup).toBe("function");
    expect(typeof plugin.server).toBe("function");
  });

  test("V2 setup registers go_usage with the V1 description", async () => {
    const hooks = await plugin.server({} as never, {});
    const v1 = (hooks.tool as unknown as Record<string, { description: string }>)[TOOL_NAME];
    const { registered, ctx } = v2Harness();

    await plugin.setup(ctx as never);

    expect(registered.map((tool) => tool.name)).toEqual([TOOL_NAME]);
    expect(registered[0].description).toBe(v1.description);
    expect(registered[0].input).toEqual(toolInputSchema());
  });

  test("V2 tool input is JSON Schema without the $schema dialect marker", () => {
    const schema = toolInputSchema();

    expect(schema).not.toHaveProperty("$schema");
    expect(JSON.stringify(schema)).not.toContain("$schema");
    expect(schema.type).toBe("object");
    expect(schema.properties).toEqual({});
    expect(schema.additionalProperties).toBe(false);
  });
});

describe("result normalisation", () => {
  test("V2 returns `{ content }`, byte-identical to the V1 string", async () => {
    const result = await runV2(noKey);

    expect(Object.keys(result)).toEqual(["content"]);
    expect(result.content).toBe(await runV1(noKey));
    expect(result.content?.split("\n")[0]).toBe("available: unknown");
  });

  test("`extraUsage: true` reaches both halves", async () => {
    const v1 = await runV1(usedUp, true);
    const v2 = await runV2(usedUp, true);

    expect(v1).toContain("extra usage: active");
    expect(v2.content).toBe(v1);
  });

  test("without extra usage a used-up limit reports `available: no` in both halves", async () => {
    const v1 = await runV1(usedUp, false);
    const v2 = await runV2(usedUp, false);

    expect(v1.split("\n")[0]).toBe("available: no");
    expect(v2.content).toBe(v1);
  });
});
