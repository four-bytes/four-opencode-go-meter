import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { findGoKey, opencodeDataDir, parseAuthKey } from "./key-resolver.js";

let root: string;
let dataDir: string;
let stateDir: string;
let secretsDir: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "go-meter-"));
  dataDir = path.join(root, "data");
  stateDir = path.join(root, "state");
  secretsDir = path.join(root, "secrets");
  for (const d of [dataDir, stateDir, secretsDir]) mkdirSync(d);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const auth = (dir: string, body: unknown) =>
  writeFileSync(path.join(dir, "auth.json"), typeof body === "string" ? body : JSON.stringify(body));

describe("parseAuthKey", () => {
  test("reads the opencode-go entry only", () => {
    expect(parseAuthKey(JSON.stringify({ "opencode-go": { type: "api", key: " sk-go " } }))).toBe("sk-go");
    expect(parseAuthKey(JSON.stringify({ opencode: { type: "api", key: "sk-zen" } }))).toBeUndefined();
  });

  test("malformed JSON → undefined", () => {
    expect(parseAuthKey("{nope")).toBeUndefined();
  });
});

describe("findGoKey", () => {
  test("data dir auth.json wins", () => {
    auth(dataDir, { "opencode-go": { key: "from-data" } });
    auth(stateDir, { "opencode-go": { key: "from-state" } });
    expect(findGoKey({ dataDir, stateDir, secretsDir, env: { OPENCODE_GO_API_KEY: "from-env" } })).toBe("from-data");
  });

  test("falls back to state dir, then secrets file, then env", () => {
    auth(dataDir, "{broken");
    auth(stateDir, { "opencode-go": { key: "from-state" } });
    expect(findGoKey({ dataDir, stateDir, secretsDir })).toBe("from-state");

    rmSync(path.join(stateDir, "auth.json"));
    writeFileSync(path.join(secretsDir, "opencode-go-key"), "from-secrets\n");
    expect(findGoKey({ dataDir, stateDir, secretsDir })).toBe("from-secrets");

    rmSync(path.join(secretsDir, "opencode-go-key"));
    expect(findGoKey({ dataDir, stateDir, secretsDir, env: { OPENCODE_GO_API_KEY: "go-env", OPENCODE_API_KEY: "x" } })).toBe(
      "go-env",
    );
    expect(findGoKey({ dataDir, stateDir, secretsDir, env: { OPENCODE_API_KEY: "generic-env" } })).toBe("generic-env");
    expect(findGoKey({ dataDir, stateDir, secretsDir, env: {} })).toBeUndefined();
  });

  test("unreadable key file throws instead of reporting no key", () => {
    if (process.getuid?.() === 0) return; // root ignores file modes
    const f = path.join(secretsDir, "opencode-go-key");
    writeFileSync(f, "k");
    chmodSync(f, 0o000);
    expect(() => findGoKey({ secretsDir })).toThrow();
  });
});

describe("opencodeDataDir", () => {
  test("honours XDG_DATA_HOME", () => {
    expect(opencodeDataDir({ XDG_DATA_HOME: "/x" }, "/home/u")).toBe(path.join("/x", "opencode"));
    expect(opencodeDataDir({}, "/home/u")).toBe(path.join("/home/u", ".local", "share", "opencode"));
  });
});
