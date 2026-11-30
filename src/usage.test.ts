import { describe, expect, test } from "bun:test";
import {
  fetchUsage,
  fetchUsageWithKeys,
  formatDuration,
  formatReport,
  formatShort,
  isAvailable,
  maxPercent,
  meterRows,
  parseUsage,
  redact,
  USAGE_URL,
  type FetchLike,
} from "./usage.js";

// Shape from https://opencode.ai/docs/go (section "Usage")
const DOC_BODY = {
  usage: {
    rolling: { status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" },
    weekly: { status: "ok", percent: 12, resetsAt: "2026-11-23T00:00:00.000Z" },
    monthly: { status: "ok", percent: 40, resetsAt: "2026-12-10T00:00:00.000Z" },
  },
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const fakeFetch = (res: Response | Error): { fn: FetchLike; calls: { url: string; init?: RequestInit }[] } => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    if (res instanceof Error) throw res;
    return res;
  };
  return { fn, calls };
};

describe("parseUsage", () => {
  test("parses the documented shape", () => {
    const u = parseUsage(DOC_BODY)!;
    expect(u.rolling).toEqual({ status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" });
    expect(u.weekly?.percent).toBe(12);
    expect(u.monthly?.percent).toBe(40);
  });

  test("clamps percent, keeps it unrounded", () => {
    const u = parseUsage({ usage: { rolling: { status: "ok", percent: 120.4 }, weekly: { percent: -3 }, monthly: { percent: 99.6 } } })!;
    expect(u.rolling?.percent).toBe(100);
    expect(u.weekly?.percent).toBe(0);
    expect(u.monthly?.percent).toBe(99.6);
  });

  test("missing status is unknown, not ok", () => {
    expect(parseUsage({ usage: { rolling: { percent: 10 } } })!.rolling?.status).toBe("unknown");
  });

  test("rejects bodies without meters", () => {
    expect(parseUsage({})).toBeUndefined();
    expect(parseUsage(null)).toBeUndefined();
    expect(parseUsage({ usage: { rolling: { status: "ok" } } })).toBeUndefined();
  });
});

describe("fetchUsage", () => {
  test("no key → no-key, no request", async () => {
    const { fn, calls } = fakeFetch(json(200, DOC_BODY));
    expect(await fetchUsage(undefined, fn)).toEqual({ kind: "no-key" });
    expect(calls.length).toBe(0);
  });

  test("sends bearer key to the documented URL", async () => {
    const { fn, calls } = fakeFetch(json(200, DOC_BODY));
    const r = await fetchUsage("sk-test", fn);
    expect(r.kind).toBe("ok");
    expect(calls[0]!.url).toBe(USAGE_URL);
    expect((calls[0]!.init!.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
  });

  test("401 → invalid-key with server message", async () => {
    const { fn } = fakeFetch(json(401, { error: { type: "authentication_error", message: "This API key has expired." } }));
    expect(await fetchUsage("k", fn)).toEqual({ kind: "invalid-key", message: "This API key has expired." });
  });

  test("403 → no-subscription", async () => {
    const { fn } = fakeFetch(
      json(403, { type: "error", error: { type: "EntitlementError", message: "OpenCode Go subscription required." } }),
    );
    expect(await fetchUsage("k", fn)).toEqual({ kind: "no-subscription", message: "OpenCode Go subscription required." });
  });

  test("500 → api-error", async () => {
    const { fn } = fakeFetch(new Response("boom", { status: 500 }));
    expect(await fetchUsage("k", fn)).toEqual({ kind: "api-error", status: 500 });
  });

  test("key is redacted from upstream messages", async () => {
    const { fn } = fakeFetch(json(401, { error: { message: "bad key sk-secret-123 rejected" } }));
    expect(await fetchUsage("sk-secret-123", fn)).toEqual({ kind: "invalid-key", message: "bad key *** rejected" });
    const { fn: boom } = fakeFetch(new Error("failed for sk-secret-123"));
    expect(await fetchUsage("sk-secret-123", boom)).toEqual({ kind: "unreachable", message: "failed for ***" });
    expect(redact("x".repeat(300), "k").length).toBe(201);
  });

  test("network error → unreachable, never throws", async () => {
    const { fn } = fakeFetch(new Error("ECONNREFUSED"));
    expect(await fetchUsage("k", fn)).toEqual({ kind: "unreachable", message: "ECONNREFUSED" });
  });

  test("non-JSON 200 → bad-response", async () => {
    const { fn } = fakeFetch(new Response("<html>", { status: 200 }));
    expect(await fetchUsage("k", fn)).toEqual({ kind: "bad-response" });
  });
});

describe("fetchUsageWithKeys", () => {
  const byKey = (map: Record<string, Response>): { fn: FetchLike; tried: string[] } => {
    const tried: string[] = [];
    const fn: FetchLike = async (_url, init) => {
      const key = (init!.headers as Record<string, string>).Authorization.slice(7);
      tried.push(key);
      return map[key]!.clone() as Response;
    };
    return { fn, tried };
  };

  test("expired first key → falls through to the next", async () => {
    const { fn, tried } = byKey({
      "key-expired-0001": json(401, { error: { message: "expired" } }),
      "key-fresh-000002": json(200, DOC_BODY),
    });
    const r = await fetchUsageWithKeys(["key-expired-0001", "key-fresh-000002"], fn);
    expect(r.kind).toBe("ok");
    expect(tried).toEqual(["key-expired-0001", "key-fresh-000002"]);
  });

  test("403 is final, no further keys tried", async () => {
    const { fn, tried } = byKey({ "key-nogo-0000001": json(403, { error: { message: "no go" } }), "key-other-000002": json(200, DOC_BODY) });
    const r = await fetchUsageWithKeys(["key-nogo-0000001", "key-other-000002"], fn);
    expect(r.kind).toBe("no-subscription");
    expect(tried).toEqual(["key-nogo-0000001"]);
  });

  test("all keys rejected → invalid-key; none → no-key", async () => {
    const { fn } = byKey({ "key-a-0000000001": json(401, {}), "key-b-0000000002": json(401, {}) });
    expect((await fetchUsageWithKeys(["key-a-0000000001", "key-b-0000000002"], fn)).kind).toBe("invalid-key");
    expect(await fetchUsageWithKeys([], fn)).toEqual({ kind: "no-key" });
  });
});

describe("availability + formatting", () => {
  const usage = parseUsage(DOC_BODY)!;

  test("available while every meter is ok and below 100%", () => {
    expect(isAvailable(usage)).toBe(true);
    expect(isAvailable({ ...usage, weekly: { status: "rate-limited", percent: 100 } })).toBe(false);
    expect(isAvailable({ ...usage, rolling: { status: "ok", percent: 100 } })).toBe(false);
    expect(isAvailable({ ...usage, rolling: { status: "ok", percent: 99.6 } })).toBe(true);
    expect(isAvailable({ ...usage, rolling: { status: "unknown", percent: 1 } })).toBe(false);
  });

  test("99.6 % is shown as 99 %, not 100 %", () => {
    expect(formatShort({ rolling: { status: "ok", percent: 99.6 } })).toBe("5h 99%");
    expect(formatShort({ rolling: { status: "rate-limited", percent: 100 } })).toBe("5h 100%");
  });

  test("maxPercent", () => {
    expect(maxPercent(usage)).toBe(40);
  });

  test("formatShort", () => {
    expect(formatShort(usage)).toBe("5h 30% · wk 12% · mo 40%");
  });

  test("formatDuration", () => {
    expect(formatDuration(0)).toBe("now");
    expect(formatDuration(45 * 60_000)).toBe("45m");
    expect(formatDuration(2 * 3600_000 + 10 * 60_000)).toBe("2h 10m");
    expect(formatDuration(3 * 86400_000 + 5 * 3600_000)).toBe("3d 5h");
  });

  test("formatReport ok", () => {
    const now = Date.parse("2026-11-21T12:50:00.000Z");
    expect(formatReport({ kind: "ok", usage }, now)).toBe(
      [
        "available: yes",
        "5-hour: 30% used, ok, resets in 2h 10m",
        "weekly: 12% used, ok, resets in 1d 11h",
        "monthly: 40% used, ok, resets in 18d 11h",
      ].join("\n"),
    );
  });

  test("formatReport rate-limited", () => {
    const r = formatReport({ kind: "ok", usage: { rolling: { status: "rate-limited", percent: 100 } } });
    expect(r.split("\n")[0]).toBe("available: no");
  });

  test("formatReport error", () => {
    const r = formatReport({ kind: "invalid-key", message: "expired" });
    expect(r.split("\n").slice(0, 2)).toEqual(["available: unknown", "error: INVALID KEY — expired"]);
  });

  test("meterRows: tone per meter + reset", () => {
    const now = Date.parse("2026-11-21T12:50:00.000Z");
    const rows = meterRows(
      {
        rolling: { status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" },
        weekly: { status: "ok", percent: 85 },
        monthly: { status: "rate-limited", percent: 100 },
      },
      now,
    );
    expect(rows.map((r) => [r.label, r.tone, r.resetIn])).toEqual([
      ["5h", "success", "2h 10m"],
      ["wk", "warning", undefined],
      ["mo", "error", undefined],
    ]);
  });

  test("extraUsage: exhausted limit stays available, billed note, warning tone", () => {
    const u = { rolling: { status: "ok", percent: 0 }, monthly: { status: "rate-limited", percent: 100 } };
    expect(isAvailable(u)).toBe(false);
    expect(isAvailable(u, true)).toBe(true);
    const r = formatReport({ kind: "ok", usage: u }, 0, { extraUsage: true }).split("\n");
    expect(r[0]).toBe("available: yes");
    expect(r[1]).toStartWith("extra usage: active");
    expect(formatReport({ kind: "ok", usage: { rolling: { status: "ok", percent: 5 } } }, 0, { extraUsage: true })).not.toContain(
      "extra usage",
    );
    expect(meterRows(u, 0, true).map((x) => x.tone)).toEqual(["success", "warning"]);
    expect(meterRows(u, 0).map((x) => x.tone)).toEqual(["success", "error"]);
  });
});
