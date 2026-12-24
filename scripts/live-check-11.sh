#!/usr/bin/env bash
# Live check for issue #9 / PR #11 — one default export serving OpenCode V1 (1.19.6) and V2 (2.4.3).
# Read-only: it never reads or writes the opencode config or any personal configuration, and sends no request
# unless you pass --live (one GET with your own Go key; output is the same redacted report the agent sees).
#
#   bash scripts/live-check-11.sh          # offline checks
#   bash scripts/live-check-11.sh --live   # also call go_usage once
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "OpenCode Go meter — dual V1/V2 live check"
if command -v opencode >/dev/null 2>&1; then
  echo "opencode: $(opencode --version 2>/dev/null || echo unknown)"
else
  echo "opencode: not on PATH"
fi
echo

if [[ ! -f dist/four-opencode-go-meter.js ]]; then
  echo "dist/four-opencode-go-meter.js missing — run: bun run build" >&2
  exit 1
fi

echo "== V1 (server) and V2 (id + setup) on one default export =="
if ! bun -e '
const m = await import("./dist/four-opencode-go-meter.js");
const p = m.default;
const mark = (good) => (good ? "  \x1b[32mOK\x1b[0m   " : "  \x1b[31mFAIL\x1b[0m ");

const v1Hooks = await p.server({}, {});
const v1Tools = v1Hooks?.tool ?? {};
const v1 = v1Tools.go_usage;

const registered = [];
const ctx = {
  options: {},
  tool: {
    transform: async (callback) => {
      callback({ add: (definition) => registered.push(definition) });
      return { dispose: async () => {} };
    },
  },
};
await p.setup(ctx);
const v2 = registered[0] ?? {};

const input = JSON.stringify(v2.input ?? {});
const checks = [
  ["default export is a single object", p !== null && typeof p === "object"],
  ["id stays four-opencode-go-meter", p.id === "four-opencode-go-meter"],
  ["V1: server() is a function", typeof p.server === "function"],
  ["V1: server() registers exactly go_usage", Object.keys(v1Tools).join(",") === "go_usage"],
  ["V1: go_usage has an execute function", typeof v1?.execute === "function"],
  ["V2: setup() is a function", typeof p.setup === "function"],
  ["V2: setup() registers exactly one tool", registered.length === 1],
  ["V2: tool name is go_usage", v2.name === "go_usage"],
  ["V2: description identical to V1", v2.description === v1?.description],
  ["V2: input is an empty object schema", v2.input?.type === "object" && Object.keys(v2.input?.properties ?? {}).length === 0],
  ["V2: input carries no $schema dialect marker", !input.includes("$schema")],
  ["V2: execute is a function", typeof v2.execute === "function"],
];
let failed = 0;
for (const [label, good] of checks) {
  if (!good) failed += 1;
  console.log(mark(good) + label);
}
process.exit(failed ? 1 : 0);
'; then
  echo "-> V1/V2 contract broken" >&2
  exit 1
fi

if [[ "${1:-}" == "--live" ]]; then
  echo
  echo "== Live report (one GET to opencode.ai with your Go key) =="
  bun -e '
const m = await import("./dist/four-opencode-go-meter.js");
const hooks = await m.default.server({}, {});
console.log(await hooks.tool.go_usage.execute({}, {}));
'
fi

echo
echo "== Manual check on your live V1 (not run here) =="
cat <<'CHECKLIST'
After merge + restart of OpenCode 1.19.6 (the plugin is loaded from the main checkout, so this
script never points opencode at the worktree):
  1. V1 sidebar (tui.json active): the GO block shows the 5h / wk / mo bars with reset countdowns
     and refreshes within 30 s on its own (no tool call). An empty sidebar means the `tui` export
     registered no `sidebar_content` slot — check the opencode log for this plugin id.
  2. V1 tool (opencode.json active): in a session the agent can call go_usage; first line is
     "available: yes|no|unknown".
  3. No plugin-load error in the opencode log; tool name is exactly go_usage.
  4. V2 (cli.json active): the same sidebar block and tool appear once each (no duplicate rows),
     and the sidebar refreshes after an assistant message.
CHECKLIST
