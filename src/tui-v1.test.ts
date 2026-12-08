// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { describe, expect, test } from "bun:test";
import type { TuiPluginApi, TuiPluginMeta } from "@opencode-ai/plugin/tui";
import tuiModule, { tui, v2Plugin } from "./tui.jsx";

interface RegisteredSlots {
  order?: number;
  slots?: Record<string, unknown>;
}

/** Minimal V1 host: records slot registrations instead of applying them. */
function v1Harness() {
  const registered: RegisteredSlots[] = [];
  const api = {
    slots: {
      register: (config: unknown) => {
        registered.push(config as RegisteredSlots);
        return () => {};
      },
    },
    theme: { current: { text: "#fff", accent: "#0af" } },
  };
  return { registered, api };
}

/** Minimal V2 host: records `ui.slot` claims instead of applying them. */
function v2Harness() {
  const claims: Array<Record<string, unknown>> = [];
  // `ui.slot` returns `() => void`, the plugin cleanup handle.
  const handle = () => {};
  const context = {
    theme: { text: { base: "#fff" }, hue: { accent: { 500: "#0af" } } },
    data: {
      session: {
        message: {
          list: () => [],
        },
      },
    },
    ui: {
      slot: (claim: Record<string, unknown>) => {
        claims.push(claim);
        return handle;
      },
    },
  };
  return { claims, handle, context };
}

describe("dual TUI export (V1 + V2)", () => {
  test("default export carries id, setup and tui", () => {
    expect(tuiModule.id).toBe("four-opencode-go-meter");
    expect(typeof tuiModule.setup).toBe("function");
    expect(typeof tuiModule.tui).toBe("function");
    expect(tuiModule.tui).toBe(tui);
  });

  test("V1 tui registers the sidebar slot exactly once", async () => {
    const { registered, api } = v1Harness();

    const result = tui(api as unknown as TuiPluginApi, undefined, {} as TuiPluginMeta);

    await expect(result).resolves.toBeUndefined();
    expect(registered).toHaveLength(1);
    const config = registered[0]!;
    expect(config.order).toBe(60);
    expect(Object.keys(config.slots ?? {})).toEqual(["sidebar_content"]);
  });

  test("V2 setup claims sidebar.content once and returns the handle", async () => {
    const { claims, handle, context } = v2Harness();

    const cleanup = await v2Plugin.setup(context as never);

    expect(cleanup).toBe(handle);
    expect(claims).toHaveLength(1);
    expect(claims[0]!.append).toBe("sidebar.content");
    expect(typeof claims[0]!.render).toBe("function");
  });
});
