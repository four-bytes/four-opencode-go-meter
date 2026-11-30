// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG

/** Anything opencode's theme hands out: an @opentui RGBA (toInts → 0–255) or a CSS hex string. */
export type ThemeColor = string | { toInts(): [number, number, number, number] };

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/**
 * Theme colour → "#rrggbb". The plugin-lib ProgressBar takes hex strings and picks its
 * label colour by WCAG contrast from them, so the opencode theme RGBA must be converted.
 */
export function toHex(color: ThemeColor | undefined, fallback = "#888888"): string {
  if (!color) return fallback;
  if (typeof color === "string") return color;
  try {
    const [r, g, b] = color.toInts();
    return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  } catch {
    return fallback;
  }
}
