import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import plugin, { readUsage } from "./four-opencode-go-meter.js";
import { formatReport, type FetchLike } from "./usage.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "go-meter-srv-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const failingFetch: FetchLike = async () => {
  throw new Error("offline");
};

describe("four-opencode-go-meter", () => {
  test("exports id", () => {
    expect(plugin.id).toBe("four-opencode-go-meter");
  });

  test("server accepts plugin options", async () => {
    const hooks = await (plugin.server as (i: unknown, o?: unknown) => Promise<{ tool?: Record<string, unknown> }>)({}, { extraUsage: true });
    expect(Object.keys(hooks.tool ?? {})).toEqual(["go_usage"]);
  });

  test("server registers the go_usage tool", async () => {
    const hooks = (await (plugin.server as () => Promise<{ tool?: Record<string, unknown> }>)()) ?? {};
    expect(Object.keys(hooks.tool ?? {})).toEqual(["go_usage"]);
  });
});

describe("readUsage (tool path) never throws", () => {
  test("no key anywhere → no-key report", async () => {
    const r = await readUsage(failingFetch, { dataDir: dir, secretsDir: dir, env: {} });
    expect(r).toEqual({ kind: "no-key" });
    expect(formatReport(r).split("\n")[0]).toBe("available: unknown");
  });

  test("network failure → unreachable report without the key", async () => {
    writeFileSync(path.join(dir, "auth.json"), JSON.stringify({ "opencode-go": { key: "sk-abc" } }));
    const report = formatReport(await readUsage(failingFetch, { dataDir: dir, env: {} }));
    expect(report).toContain("error: unreachable — offline");
    expect(report).not.toContain("sk-abc");
  });

  test("unreadable sources → key-error, not a throw", async () => {
    // a directory where the key file is expected → EISDIR
    mkdirSync(path.join(dir, "opencode-go-key"));
    const r = await readUsage(failingFetch, { secretsDir: dir, env: {} });
    expect(r).toEqual({ kind: "key-error", code: "EISDIR" });
  });
});
