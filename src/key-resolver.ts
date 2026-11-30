// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export interface GoKeySources {
  /** opencode data dir containing auth.json — primary location ($XDG_DATA_HOME/opencode) */
  dataDir?: string;
  /** opencode state dir (api.state.path.state) — fallback location for auth.json */
  stateDir?: string;
  /** dir containing the opencode-go-key file (e.g. ~/.secrets) */
  secretsDir?: string;
  /** environment variables */
  env?: Record<string, string | undefined>;
}

/**
 * auth.json provider ids that can hold a key valid for Go, in lookup order. `opencode auth login`
 * may store a new console key under `opencode` (Zen) while `opencode-go` still holds an expired one.
 */
export const AUTH_PROVIDER_IDS = ["opencode-go", "opencode"] as const;
export const SECRETS_FILE = "opencode-go-key";

/** opencode data dir: $XDG_DATA_HOME/opencode, default ~/.local/share/opencode */
export function opencodeDataDir(
  env: Record<string, string | undefined> = process.env,
  home: string = os.homedir(),
): string {
  const xdg = env.XDG_DATA_HOME?.trim();
  return path.join(xdg ? xdg : path.join(home, ".local", "share"), "opencode");
}

function clean(key: unknown): string | undefined {
  if (typeof key !== "string") return undefined;
  const trimmed = key.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Reads a file; a missing file yields undefined. Any other error (permissions,
 * a directory instead of a file, …) is rethrown so it is not reported as "no key".
 */
function readOptional(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
}

/** All Go-capable keys in one auth.json, in AUTH_PROVIDER_IDS order. Malformed JSON → []. */
export function parseAuthKeys(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as Record<string, { key?: unknown } | undefined>;
    return AUTH_PROVIDER_IDS.map((id) => clean(parsed?.[id]?.key)).filter((k): k is string => !!k);
  } catch {
    return [];
  }
}

export function parseAuthKey(json: string): string | undefined {
  return parseAuthKeys(json)[0];
}

export function readAuthKeys(dir: string): string[] {
  const content = readOptional(path.join(dir, "auth.json"));
  return content === undefined ? [] : parseAuthKeys(content);
}

export function readSecretsKey(secretsDir: string): string | undefined {
  return clean(readOptional(path.join(secretsDir, SECRETS_FILE)));
}

/**
 * All candidate keys, deduplicated, in lookup order: auth.json in the data dir
 * (`opencode-go`, then `opencode`) → same in the state dir → ~/.secrets/opencode-go-key →
 * OPENCODE_GO_API_KEY → OPENCODE_API_KEY. The caller tries them until one is accepted.
 * A malformed auth.json is skipped; an unreadable file throws.
 */
export function findGoKeys(sources: GoKeySources): string[] {
  const keys: (string | undefined)[] = [];
  for (const dir of [sources.dataDir, sources.stateDir]) {
    if (dir) keys.push(...readAuthKeys(dir));
  }
  if (sources.secretsDir) keys.push(readSecretsKey(sources.secretsDir));
  keys.push(clean(sources.env?.OPENCODE_GO_API_KEY), clean(sources.env?.OPENCODE_API_KEY));
  return [...new Set(keys.filter((k): k is string => !!k))];
}

export function findGoKey(sources: GoKeySources): string | undefined {
  return findGoKeys(sources)[0];
}

/** Default sources for the running process. */
export function defaultKeySources(stateDir?: string): GoKeySources {
  return {
    dataDir: opencodeDataDir(process.env),
    stateDir,
    secretsDir: path.join(os.homedir(), ".secrets"),
    env: process.env,
  };
}
