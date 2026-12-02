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
 *
 * The check is specifier-based, not value-based: it collects the module
 * specifier of every import/re-export form, so a namespace import, a re-export,
 * a bare side-effect import or a dynamic import cannot slip through. Dynamic
 * specifiers may be quoted or a static template literal; a template literal with
 * `${…}` is rejected outright, because it cannot be verified without running the
 * code. (Comments and strings are not stripped — an `import(…)` inside them is
 * read as if it were code.)
 */

/** Component identifiers that only exist in the lib and must never be bound from it. */
const LIB_COMPONENTS = [
  "UsageMeter",
  "MeterRow",
  "PercentBar",
  "StatusPanel",
  "StatusLine",
  "Spinner",
  "ProgressBar",
  "TokenMeter",
];

interface Specifier {
  /** Import/export clause; empty for a bare import, `import()` or `require()`. */
  clause: string;
  /** The module specifier exactly as written. */
  specifier: string;
}

/** Every module specifier the source imports or re-exports, in any form. */
function moduleSpecifiers(source: string): Specifier[] {
  // A specifier built at runtime cannot be checked statically, and it is
  // exactly what this guard exists to forbid: refuse it instead of skipping it.
  const computed = /\b(?:import|require)\s*\(\s*`[^`]*\$\{/.exec(source);
  if (computed) {
    throw new Error(`computed module specifier is not allowed: ${JSON.stringify(computed[0])}`);
  }

  const found: Specifier[] = [];
  const push = (specifier: string, clause = "") => found.push({ clause, specifier });

  // `import x from "m"`, `import * as x from "m"`, `import { … } from "m"`,
  // `export { … } from "m"`, `export * from "m"`. The clause never contains a
  // quote or semicolon, so the lazy match cannot jump into the next statement.
  for (const match of source.matchAll(/\b(?:import|export)\s+([^;"']*?)\bfrom\s*["']([^"']+)["']/g)) {
    push(match[2], match[1]);
  }
  // bare side-effect import: `import "m"`
  for (const match of source.matchAll(/\bimport\s*["']([^"']+)["']/g)) push(match[1]);
  // dynamic `import("m")` / `import(`m`)` and `require("m")` / `require(`m`)`.
  // A template literal is matched only when it holds no `${…}` (rejected above).
  for (const match of source.matchAll(/\b(?:import|require)\s*\(\s*(?:["']([^"']+)["']|`([^`]*)`)\s*\)/g)) {
    push(match[1] ?? match[2]);
  }
  return found;
}

/**
 * Value bindings of an import/export clause. `import type …` and inline
 * `type X` specifiers are dropped (types are always fine); a default import or
 * `* as ns` stays visible as a token so it fails equality later.
 */
function clauseValues(clause: string): string[] {
  const trimmed = clause.trim();
  if (!trimmed || /^type\s/.test(trimmed)) return [];
  const named = /\{([\s\S]*)\}/.exec(trimmed)?.[1] ?? "";
  const outside = trimmed.replace(/\{[\s\S]*\}/, "").replace(/,/g, " ").trim();
  const values = outside ? [outside] : [];
  for (const part of named.split(",")) {
    const token = part.trim();
    if (!token || /^type\s/.test(token)) continue;
    values.push(token);
  }
  return values;
}

/** Names the source declares itself or imports from one of its own (relative) modules. */
function localBindings(source: string): Set<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(/\b(?:function|const|let|var|interface|type|class)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(match[1]);
  }
  for (const match of source.matchAll(/\bimport\s+([^;"']*?)\bfrom\s*["']\.[^"']*["']/g)) {
    const clause = match[1];
    const named = /\{([\s\S]*)\}/.exec(clause)?.[1] ?? "";
    const outside = clause.replace(/\{[\s\S]*\}/, "").replace(/,/g, " ").trim();
    if (outside) names.add(outside);
    for (const part of named.split(",")) {
      const token = part.trim().replace(/^type\s+/, "");
      if (token) names.add(token);
    }
  }
  return names;
}

describe("src/tui.tsx lib imports", () => {
  const source = readFileSync(SOURCE_URL, "utf8");
  const specifiers = moduleSpecifiers(source);
  const libSpecifiers = specifiers.filter((entry) => entry.specifier.startsWith(LIB));
  const libValues = libSpecifiers.flatMap((entry) => clauseValues(entry.clause));

  test("every lib specifier is exactly the package root", () => {
    // Set equality: the root must be present, and `tui-components`,
    // `tui-components-v2`, `/tui`, `/src/…` must not appear at all.
    expect([...new Set(libSpecifiers.map((entry) => entry.specifier))]).toEqual([LIB]);
  });

  test("the only value taken from the lib is statusThemeFromOpencode", () => {
    // A namespace or default import from the root lands here as `* as ns` / a bare name.
    expect(libValues).toEqual(["statusThemeFromOpencode"]);
  });

  test("no lib component identifier is bound from the lib", () => {
    for (const name of LIB_COMPONENTS) expect(libValues).not.toContain(name);
  });

  test("component identifiers in the file are declared locally, not imported from the lib", () => {
    // `ProgressBar` is the local bar and `MeterRow` the view-model type from
    // `./usage.js`; both names also exist in the lib, so they may appear only
    // as local bindings.
    const local = localBindings(source);
    for (const name of LIB_COMPONENTS) {
      if (!new RegExp(`\\b${name}\\b`).test(source)) continue;
      expect(local.has(name)).toBe(true);
    }
  });
});

/**
 * The guard is a regex over source text, so it can pass for the wrong reason.
 * These mutations feed it exactly the shapes it must catch, and are the proof
 * that the rule above is not vacuous.
 */
describe("guard self-proof: dynamic specifier mutations", () => {
  const SUBPATH = `${LIB}/tui-components-v2`;

  test("a backtick dynamic import is read and fails the package-root rule", () => {
    const mutant = [
      "export async function load() {",
      "  return await import(`" + SUBPATH + "`);",
      "}",
      "const legacy = require(`" + SUBPATH + "`);",
    ].join("\n");
    const specifiers = moduleSpecifiers(mutant);
    expect(specifiers.map((entry) => entry.specifier)).toEqual([SUBPATH, SUBPATH]);
    // Same assertion as "every lib specifier is exactly the package root".
    expect([...new Set(specifiers.map((entry) => entry.specifier))]).not.toEqual([LIB]);
  });

  test("a static backtick import of the package root is still accepted", () => {
    const mutant = "const lib = await import(`" + LIB + "`);";
    expect(moduleSpecifiers(mutant).map((entry) => entry.specifier)).toEqual([LIB]);
  });

  test("an interpolated dynamic specifier fails outright", () => {
    // A computed specifier cannot be verified statically, so it is refused
    // rather than silently skipped.
    const mutant = "const lib = await import(`" + LIB + "/${name}`);";
    expect(() => moduleSpecifiers(mutant)).toThrow(/computed module specifier/);
  });
});
