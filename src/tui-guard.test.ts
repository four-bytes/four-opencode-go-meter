// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const SOURCE_URL = new URL("./tui.tsx", import.meta.url);
const LIB = "@four-bytes/opencode-plugin-lib";

/**
 * Cheap regression guard: rendering must stay local. The lib's components bind
 * to their own `@opentui/solid` instance and crash the V2 slot with
 * "No renderer found", so only the pure `statusThemeFromOpencode` helper (plus
 * types) may be imported.
 */
const IMPORT = /import\s+([^;]*?)\s+from\s+["']@four-bytes\/opencode-plugin-lib[^"']*["']/g;

interface LibImport {
  /** `import type { X } from "…"` — types are always fine. */
  typeOnly: boolean;
  /** Named specifiers, `type` markers stripped, minus inline type specifiers. */
  values: string[];
}

function libImports(source: string): LibImport[] {
  return [...source.matchAll(IMPORT)].map((match) => {
    const typeOnly = /^\s*type\s/.test(match[1]);
    const body = typeOnly ? match[1].replace(/^\s*type\s+/, "") : match[1];
    const named = /\{([^}]*)\}/.exec(body)?.[1] ?? "";
    const values = named
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && !part.startsWith("type "));
    return { typeOnly, values };
  });
}

describe("src/tui.tsx lib imports", () => {
  const source = readFileSync(SOURCE_URL, "utf8");
  const imports = libImports(source);

  test("the only lib value imported is statusThemeFromOpencode", () => {
    const values = imports.filter((entry) => !entry.typeOnly).flatMap((entry) => entry.values);
    expect(values).toEqual(["statusThemeFromOpencode"]);
  });

  test("imports no component from the lib", () => {
    expect(source).not.toContain("UsageMeter");
    expect(source).not.toContain("tui-components/");
  });

  test("has no dynamic lib import", () => {
    expect(source).not.toMatch(/import\s*\(\s*["']@four-bytes\/opencode-plugin-lib/);
    expect(source).not.toMatch(/require\s*\(\s*["']@four-bytes\/opencode-plugin-lib/);
  });
});
