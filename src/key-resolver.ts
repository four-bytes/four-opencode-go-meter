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

/** auth.json provider id written by `opencode auth login` for OpenCode Go */
export const AUTH_PROVIDER_ID = "opencode-go";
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

export function parseAuthKey(json: string): string | undefined {
  try {
    const parsed = JSON.parse(json) as Record<string, { key?: unknown } | undefined>;
    return clean(parsed?.[AUTH_PROVIDER_ID]?.key);
  } catch {
    return undefined;
  }
}

export function readAuthKey(dir: string): string | undefined {
  const content = readOptional(path.join(dir, "auth.json"));
  return content === undefined ? undefined : parseAuthKey(content);
}

export function readSecretsKey(secretsDir: string): string | undefined {
  return clean(readOptional(path.join(secretsDir, SECRETS_FILE)));
}

/**
 * Lookup order: auth.json in the data dir → auth.json in the state dir →
 * ~/.secrets/opencode-go-key → OPENCODE_GO_API_KEY → OPENCODE_API_KEY.
 * A malformed auth.json is skipped; an unreadable file throws.
 */
export function findGoKey(sources: GoKeySources): string | undefined {
  for (const dir of [sources.dataDir, sources.stateDir]) {
    if (!dir) continue;
    const key = readAuthKey(dir);
    if (key) return key;
  }

  if (sources.secretsDir) {
    const key = readSecretsKey(sources.secretsDir);
    if (key) return key;
  }

  return clean(sources.env?.OPENCODE_GO_API_KEY) ?? clean(sources.env?.OPENCODE_API_KEY);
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
