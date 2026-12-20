// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { describe, expect, test } from "bun:test";
import { statusThemeFromOpencode } from "@four-bytes/opencode-plugin-lib";
import { resolveStatusTheme, type GoHost } from "./tui.js";

/** Minimal @opentui RGBA stand-in: `toInts()` yields 0–255 channels. */
function rgba(hex: string) {
  const value = hex.replace("#", "");
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  return { toInts: () => [r, g, b, 255] as [number, number, number, number] };
}

function host(theme: unknown): GoHost {
  return { theme: theme as GoHost["theme"], label: "#ffffff" };
}

function relativeLuminance(hex: string): number {
  const value = hex.replace("#", "");
  const linear = (start: number) => {
    const channel = Number.parseInt(value.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(0) + 0.7152 * linear(2) + 0.0722 * linear(4);
}

describe("resolveStatusTheme track colour", () => {
  test("V1 default-dark-like theme picks border instead of backgroundElement", () => {
    const theme = {
      background: "#0a0a0a",
      backgroundPanel: rgba("#141414"),
      backgroundElement: rgba("#1e1e1e"),
      borderSubtle: rgba("#3c3c3c"),
      border: rgba("#484848"),
      borderActive: rgba("#5a5a5a"),
    };

    const resolved = resolveStatusTheme(host(theme));

    expect(resolved.track).toBe("#484848");
    expect(resolved.track).not.toBe("#0a0a0a");
    expect(resolved.track).not.toBe("#141414");
    expect(relativeLuminance(resolved.track)).toBeGreaterThan(relativeLuminance("#141414"));
  });

  test("V2 nested theme picks border.base over raised surfaces", () => {
    const theme = {
      background: {
        base: "#0a0a0a",
        raised: { base: "#141414", high: "#1e1e1e", max: "#282828" },
      },
      border: { base: rgba("#484848") },
    };

    const resolved = resolveStatusTheme(host(theme));

    expect(resolved.track).toBe("#484848");
    expect(resolved.track).not.toBe("#0a0a0a");
    expect(resolved.track).not.toBe("#141414");
  });

  test("theme with only a background falls back to a fixed lighter grey", () => {
    const theme = { background: rgba("#202020") };

    const resolved = resolveStatusTheme(host(theme));

    expect(resolved.track).toBe("#3c3c3c");
    expect(resolved.track).not.toBe("#202020");
  });

  test("ok/warn/error/busy/muted/accent still come from statusThemeFromOpencode", () => {
    const theme = {
      success: rgba("#11aa11"),
      warning: "#aa8811",
      error: rgba("#aa1111"),
      info: "#1111aa",
      textMuted: rgba("#777777"),
      accent: "#aa55aa",
      background: "#0a0a0a",
      backgroundPanel: "#141414",
      border: "#484848",
    };

    const resolved = resolveStatusTheme(host(theme));
    const expected = statusThemeFromOpencode(theme as never);

    for (const key of ["ok", "warn", "error", "busy", "muted", "accent"] as const) {
      expect(resolved[key]).toBe(expected[key]);
    }
  });
});
