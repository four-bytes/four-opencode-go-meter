// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Four Flames GmbH & Co. KG
import { paceFromWindow } from "@four-bytes/opencode-plugin-lib";

/** Official endpoint, see https://opencode.ai/docs/go (section "Usage"). */
export const USAGE_URL = "https://opencode.ai/inference/go/v1/usage";

export const METER_KEYS = ["rolling", "weekly", "monthly"] as const;
export type MeterKey = (typeof METER_KEYS)[number];

export const METER_LABEL: Record<MeterKey, string> = {
  rolling: "5h",
  weekly: "wk",
  monthly: "mo",
};

export interface Meter {
  /** "ok", or "rate-limited" once the limit is used up */
  status: string;
  /** 0–100, how much of the limit is used */
  percent: number;
  /** ISO 8601 reset time */
  resetsAt?: string;
}

export type Usage = Partial<Record<MeterKey, Meter>>;

export type UsageResult =
  | { kind: "ok"; usage: Usage }
  | { kind: "no-key" }
  | { kind: "key-error"; code: string }
  | { kind: "invalid-key"; message?: string }
  | { kind: "no-subscription"; message?: string }
  | { kind: "api-error"; status: number }
  | { kind: "bad-response" }
  | { kind: "unreachable"; message: string };

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Percent at or above which a meter is shown as a warning. */
export const WARN_PERCENT = 80;

/**
 * Strict percent parser: accepts a finite number or a numeric string,
 * optionally with a trailing `%`. `null`, empty strings, booleans and objects
 * are rejected instead of coerced (`Number(null)` / `Number("")` must not
 * silently become 0).
 */
export function parsePercent(raw: unknown): number | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== "string") return undefined;
  let text = raw.trim();
  if (!text) return undefined;
  if (text.endsWith("%")) text = text.slice(0, -1).trim();
  if (!text) return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

function toMeter(raw: unknown): Meter | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const percent = parsePercent(r.percent);
  if (percent === undefined) return undefined;
  return {
    // unknown/missing status is not treated as "ok" — see isAvailable
    status: typeof r.status === "string" ? r.status : "unknown",
    percent: Math.max(0, Math.min(100, percent)),
    resetsAt: typeof r.resetsAt === "string" ? r.resetsAt : undefined,
  };
}

export function parseUsage(body: unknown): Usage | undefined {
  const usage = (body as { usage?: Record<string, unknown> } | null)?.usage;
  if (!usage || typeof usage !== "object") return undefined;
  const out: Usage = {};
  for (const key of METER_KEYS) {
    const meter = toMeter(usage[key]);
    if (meter) out[key] = meter;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Strips the key from any upstream text and caps its length — the key must never reach the agent. */
export function redact(text: string, apiKey: string): string {
  // very short strings are not real keys; replacing them would mangle the message
  const clean = apiKey.length >= 8 ? text.split(apiKey).join("***") : text;
  return clean.length > 200 ? `${clean.slice(0, 200)}…` : clean;
}

async function errorMessage(res: Response, apiKey: string): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { error?: { message?: unknown } };
    return typeof body?.error?.message === "string" ? redact(body.error.message, apiKey) : undefined;
  } catch {
    return undefined;
  }
}

/** Never throws: every failure is mapped to a UsageResult. */
export async function fetchUsage(
  apiKey: string | undefined,
  fetchImpl: FetchLike = fetch,
  timeoutMs = 10_000,
): Promise<UsageResult> {
  if (!apiKey) return { kind: "no-key" };
  let res: Response;
  try {
    res = await fetchImpl(USAGE_URL, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    return { kind: "unreachable", message: redact(err instanceof Error ? err.message : String(err), apiKey) };
  }
  if (res.status === 401) return { kind: "invalid-key", message: await errorMessage(res, apiKey) };
  if (res.status === 403) return { kind: "no-subscription", message: await errorMessage(res, apiKey) };
  if (!res.ok) return { kind: "api-error", status: res.status };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { kind: "bad-response" };
  }
  const usage = parseUsage(body);
  return usage ? { kind: "ok", usage } : { kind: "bad-response" };
}

/** Every documented meter is present. */
export function isCompleteUsage(usage: Usage): boolean {
  return METER_KEYS.every((key) => usage[key] !== undefined);
}

/**
 * Tries keys in order. A complete ok result returns immediately, so a meter at
 * 100 % never falls through to the next key. A partial ok (missing a meter) is
 * remembered while later keys are tried. A 403 stops and returns the remembered
 * partial if any, else the 403 itself. Invalid, unreachable, malformed and
 * transient results fall through to the next key; the last failure is returned
 * if nothing succeeded.
 */
export async function fetchUsageWithKeys(
  keys: readonly string[],
  fetchImpl: FetchLike = fetch,
  timeoutMs = 10_000,
): Promise<UsageResult> {
  if (!keys.length) return { kind: "no-key" };
  let last: UsageResult = { kind: "no-key" };
  let partial: Extract<UsageResult, { kind: "ok" }> | undefined;
  for (const key of keys) {
    const result = await fetchUsage(key, fetchImpl, timeoutMs);
    switch (result.kind) {
      case "ok":
        if (isCompleteUsage(result.usage)) return result;
        partial ??= result;
        break;
      case "no-subscription":
        return partial ?? result;
      case "no-key":
      case "invalid-key":
      case "key-error":
      case "unreachable":
      case "api-error":
      case "bad-response":
        last = result;
        break;
    }
  }
  return partial ?? last;
}

export function isExhausted(usage: Usage): boolean {
  return !METER_KEYS.every((k) => {
    const m = usage[k];
    return !m || (m.status === "ok" && m.percent < 100);
  });
}

/**
 * Available while every reported meter has status "ok" and is below 100 % (unrounded).
 * Docs list only "ok" and "rate-limited"; anything else is treated as not available.
 *
 * With extra usage enabled on the Go account, requests continue past the limits (billed
 * separately), so an exhausted meter does not make Go unavailable.
 */
export function isAvailable(usage: Usage, extraUsage = false): boolean {
  if (extraUsage) return true;
  return METER_KEYS.every((k) => {
    const m = usage[k];
    return !m || (m.status === "ok" && m.percent < 100);
  });
}

/**
 * Clamps to 0–100 and maps non-finite input to 0 — mirroring the lib's `formatPercent`,
 * so a stray `NaN` never reaches a bar or label.
 */
export function clampPercent(percent: number): number {
  return Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
}

/**
 * Display value: whole percent, but never shows 100 % for a meter that is not used up.
 * Accepts a bare number so callers can reuse it for a bar label.
 */
export function displayPercent(m: Meter | number): number {
  const percent = clampPercent(typeof m === "number" ? m : m.percent);
  const r = Math.round(percent);
  return r === 100 && percent < 100 ? 99 : r;
}

/** Highest used percent across all meters. */
export function maxPercent(usage: Usage): number {
  return Math.max(0, ...METER_KEYS.map((k) => usage[k]?.percent ?? 0));
}

export function formatDuration(ms: number): string {
  if (ms <= 0) return "now";
  const totalMin = Math.ceil(ms / 60_000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d) return `${d}d${h ? ` ${h}h` : ""}`;
  if (h) return `${h}h${m ? ` ${m}m` : ""}`;
  return `${m}m`;
}

function resetIn(meter: Meter, now: number): string | undefined {
  if (!meter.resetsAt) return undefined;
  const t = Date.parse(meter.resetsAt);
  return Number.isFinite(t) ? formatDuration(t - now) : undefined;
}

/** Compact sidebar text, e.g. "5h 30% · wk 12% · mo 40%". */
export function formatShort(usage: Usage): string {
  return METER_KEYS.filter((k) => usage[k])
    .map((k) => `${METER_LABEL[k]} ${displayPercent(usage[k]!)}%`)
    .join(" · ");
}

/** Short status for non-ok results (sidebar). */
export function formatError(result: Exclude<UsageResult, { kind: "ok" }>): string {
  switch (result.kind) {
    case "no-key":
      return "NO KEY";
    case "key-error":
      return `KEY ERROR ${result.code}`.trim();
    case "invalid-key":
      return "INVALID KEY";
    case "no-subscription":
      return "NO GO SUBSCRIPTION";
    case "api-error":
      return `API ${result.status}`;
    case "bad-response":
      return "BAD RESPONSE";
    case "unreachable":
      return "unreachable";
  }
}

/** Agent-facing report for the go_usage tool. First line is machine-readable. */
export interface ReportOptions {
  /** Go account has extra usage enabled: exhausted limits are billed, not blocked. */
  extraUsage?: boolean;
}

export function formatReport(result: UsageResult, now: number = Date.now(), opts: ReportOptions = {}): string {
  if (result.kind !== "ok") {
    const detail = "message" in result && result.message ? ` — ${result.message}` : "";
    return `available: unknown\nerror: ${formatError(result)}${detail}\nOpenCode Go usage could not be read; treat Go models as possibly unavailable.`;
  }
  const { usage } = result;
  const lines = [`available: ${isAvailable(usage, opts.extraUsage) ? "yes" : "no"}`];
  if (opts.extraUsage && isExhausted(usage)) {
    lines.push("extra usage: active — a limit is used up, further requests are billed as extra usage");
  }
  const names: Record<MeterKey, string> = { rolling: "5-hour", weekly: "weekly", monthly: "monthly" };
  for (const k of METER_KEYS) {
    const m = usage[k];
    if (!m) continue;
    const reset = resetIn(m, now);
    lines.push(`${names[k]}: ${displayPercent(m)}% used, ${m.status}${reset ? `, resets in ${reset}` : ""}`);
  }
  return lines.join("\n");
}

export type Tone = "success" | "warning" | "error";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const ROLLING_WINDOW_MS = 5 * HOUR_MS;
const WEEKLY_WINDOW_MS = 7 * DAY_MS;

/**
 * Width of a meter's accounting window in milliseconds. Rolling and weekly are
 * fixed (5 h / 7 d, resetting Monday 00:00 UTC). Monthly is the billing-cycle
 * month ending at `resetsAt`: the previous anchor is the same UTC day/time one
 * month earlier, clamped to the last day of that month, and the window is the
 * distance from that anchor to the reset (not a calendar-month start).
 */
export function meterWindowMs(key: MeterKey, resetsAt?: string): number | undefined {
  if (key === "rolling") return ROLLING_WINDOW_MS;
  if (key === "weekly") return WEEKLY_WINDOW_MS;
  if (!resetsAt) return undefined;
  const resetMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetMs)) return undefined;
  const reset = new Date(resetMs);
  const monthIndex = reset.getUTCMonth() - 1;
  const previousYear = monthIndex < 0 ? reset.getUTCFullYear() - 1 : reset.getUTCFullYear();
  const previousMonth = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(previousYear, previousMonth + 1, 0)).getUTCDate();
  const previousDay = Math.min(reset.getUTCDate(), lastDay);
  const previousMs = Date.UTC(
    previousYear,
    previousMonth,
    previousDay,
    reset.getUTCHours(),
    reset.getUTCMinutes(),
    reset.getUTCSeconds(),
    reset.getUTCMilliseconds(),
  );
  const windowMs = resetMs - previousMs;
  return windowMs > 0 ? windowMs : undefined;
}

export interface MeterRow {
  key: MeterKey;
  label: string;
  /** unrounded 0–100, for the bar */
  percent: number;
  tone: Tone;
  /** "2h 10m", or undefined without a reset time */
  resetIn?: string;
  /** expected usage share 0–100 for the meter's window, when known */
  pace?: number;
}

/** Sidebar view model: one row per reported meter, coloured by its own state. */
export function meterRows(usage: Usage, now: number = Date.now(), extraUsage = false): MeterRow[] {
  return METER_KEYS.flatMap((key) => {
    const m = usage[key];
    if (!m) return [];
    const tone: Tone =
      m.status !== "ok" || m.percent >= 100
        ? extraUsage
          ? "warning"
          : "error"
        : m.percent >= WARN_PERCENT
          ? "warning"
          : "success";
    const windowMs = meterWindowMs(key, m.resetsAt);
    const pace = windowMs === undefined ? undefined : paceFromWindow(m.resetsAt, windowMs, now);
    return [{ key, label: METER_LABEL[key], percent: m.percent, tone, resetIn: resetIn(m, now), pace }];
  });
}
