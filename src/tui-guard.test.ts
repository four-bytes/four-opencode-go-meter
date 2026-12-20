// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

const SOURCE_URL = new URL("./tui.ts", import.meta.url);
const LEGACY_URL = new URL("./tui.tsx", import.meta.url);
const LIB = "@four-bytes/opencode-plugin-lib";
const LIB_TUI_COMPONENTS = `${LIB}/tui-components`;

/** Value import clauses of `import ... from "<specifier>"` (type-only imports skipped). */
function importClausesFrom(source: string, specifier: string): string[] {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `\\bimport\\s+(?!type\\s)([^;"']*?)\\bfrom\\s*["']${escaped}["']`,
    "g",
  );
  return [...source.matchAll(pattern)].map((match) => match[1] ?? "");
}

/** Value bindings in an import clause, dropping inline `type …` specifiers. */
function namedValues(clause: string): string[] {
  const body = /\{([\s\S]*)\}/.exec(clause)?.[1] ?? "";
  return body
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !/^type\s/.test(part))
    .map((part) => part.split(/\s+as\s+/)[0]!.trim());
}

describe("src/tui.ts uses the shared PercentBar component", () => {
  const source = readFileSync(SOURCE_URL, "utf8");

  test("raw TypeScript entry exists and the old tsx file is gone", () => {
    expect(existsSync(SOURCE_URL)).toBe(true);
    expect(existsSync(LEGACY_URL)).toBe(false);
  });

  test("imports PercentBar as a value from the lib's tui-components entry", () => {
    const values = importClausesFrom(source, LIB_TUI_COMPONENTS).flatMap(namedValues);
    expect(values).toContain("PercentBar");
  });

  test("renders PercentBar with the pace prop", () => {
    expect(/\bh\(\s*PercentBar\s*,/.test(source)).toBe(true);
    expect(/\bget\s+pace\s*\(\s*\)/.test(source)).toBe(true);
    expect(source).toContain("row.pace");
  });

  test("no local bar copy remains", () => {
    for (const pattern of [
      /\bfunction\s+ProgressBar\b/,
      /\breadableOn\b/,
      /\bcenterText\b/,
      /\bclampPercent\b/,
      /\bdisplayPercent\b/,
      /\bArray\.from\s*\(\s*label\b/,
    ]) {
      expect(pattern.test(source)).toBe(false);
    }
  });

  test("raw TypeScript uses the explicit @opentui/solid jsx-runtime import", () => {
    expect(/\bfrom\s+["']@opentui\/solid\/jsx-runtime["']/.test(source)).toBe(true);
    expect(/\bfrom\s+["']solid-js["']/.test(source)).toBe(true);
    expect(source).not.toContain("jsxImportSource");
  });
});
