import { describe, expect, test } from "bun:test";
import { toHex } from "./color.js";

describe("toHex", () => {
  test("RGBA-like → #rrggbb", () => {
    expect(toHex({ toInts: () => [255, 128, 0, 255] })).toBe("#ff8000");
  });
  test("strings pass through, missing/broken → fallback", () => {
    expect(toHex("#abc")).toBe("#abc");
    expect(toHex(undefined, "#111111")).toBe("#111111");
    expect(toHex({ toInts: () => { throw new Error("x"); } }, "#222222")).toBe("#222222");
  });
});
