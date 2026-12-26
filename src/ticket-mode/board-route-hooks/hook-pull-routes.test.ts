// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the hook's verdict is pure; nothing is run
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { toolVerdict } from "../hook.ts";

const EVERY_CONNECTOR = [/^mcp__.*/];

testEach("a run may not call a pull request route of the board from Bash", [
  { name: "the read", command: "curl -s 'http://127.0.0.1:7317/api/pulls/record?pull=lab%237' -H 'x-ticket-token: k'" },
  { name: "the list of approved pull requests not queued (HEY-396)", command: "curl -s http://127.0.0.1:7317/api/pulls/unqueued" },
  { name: "the close", command: "curl -X POST http://127.0.0.1:7317/api/pulls/close -d '{\"pull\":\"lab#7\",\"confirm\":true}'" },
  { name: "the close from node", command: "node -e \"fetch('http://localhost:7317/api/pulls/close', { method: 'POST' })\"" },
  { name: "the disarm (HEY-368)", command: "curl -X POST http://127.0.0.1:7317/api/pulls/disarm -d '{\"pull\":\"lab#7\",\"confirm\":true}'" },
  { name: "the arm (A11-506)", command: "curl -X POST http://127.0.0.1:7317/api/pulls/arm -d '{\"pull\":\"lab#7\",\"key\":\"A11-1\",\"confirm\":true}'" },
  { name: "the rerun (A11-555)", command: "curl -X POST http://127.0.0.1:7317/api/pulls/rerun -d '{\"pull\":\"lab#7\"}'" },
  { name: "the rebase (A11-555)", command: "curl -X POST http://127.0.0.1:7317/api/pulls/rebase -d '{\"pull\":\"lab#7\"}'" },
  { name: "a review's start (HEY-5)", command: "curl -X POST http://127.0.0.1:7317/api/pulls/review -d '{\"pull\":\"lab#7\",\"restart\":true,\"confirm\":true}'" },
  { name: "the following of a pull request", command: "curl -X POST http://127.0.0.1:7317/api/pulls/follow -d '{\"pull\":\"lab#7\",\"confirm\":true}'" },
  { name: "the list of followed pull requests", command: "curl -s http://127.0.0.1:7317/api/pulls/followed" },
  { name: "the rebase from node", command: "node -e \"fetch('http://localhost:7317/api/pulls/rebase', { method: 'POST' })\"" },
], ({ command }) => {
  const verdict = toolVerdict("Bash", { command });
  assert.equal(verdict.code, 2, command);
  assert.match(verdict.say[0], /the board's pull request routes are the person's/);
});

test("a command that names a repository's own api/pulls file, or another pulls path, is let through", () => {
  assert.deepEqual(toolVerdict("Bash", { command: "cat web/app/api/pulls/route.ts" }), { code: 0, say: [] });
  assert.deepEqual(toolVerdict("Bash", { command: "git add src/app/api/pulls/records.ts" }), { code: 0, say: [] });
  assert.deepEqual(toolVerdict("Bash", { command: "git add src/ticket-mode/pull-routes/pull-route.ts" }), { code: 0, say: [] });
});

testEach("a repository's own api/pulls/close or record file is let through: only the board's route, ended by its query, a quote, a space or the line's end, is refused", [
  { name: "close.ts", command: "cat src/app/api/pulls/close.ts" },
  { name: "record.ts", command: "git add web/api/pulls/record.ts" },
  { name: "a close folder", command: "vim app/api/pulls/close/route.ts" },
  { name: "a closed file", command: "cat app/api/pulls/closed.ts" },
  { name: "an arm folder", command: "vim app/api/pulls/arm/route.ts" },
  { name: "an armed file", command: "cat app/api/pulls/armed.ts" },
  { name: "a rerun folder", command: "vim app/api/pulls/rerun/route.ts" },
  { name: "a rebased file", command: "cat app/api/pulls/rebased.ts" },
  { name: "a review folder", command: "vim app/api/pulls/review/route.ts" },
  { name: "a follow folder", command: "vim app/api/pulls/follow/route.ts" },
  { name: "a reviews file", command: "cat app/api/pulls/reviews.ts" },
], ({ command }) => {
  assert.deepEqual(toolVerdict("Bash", { command }), { code: 0, say: [] });
});

test("A11-476's tracker routes are still refused", () => {
  assert.equal(toolVerdict("Bash", { command: "curl -X POST http://127.0.0.1:7317/api/tracker/tickets" }).code, 2);
  assert.equal(toolVerdict("Bash", { command: "curl -X POST http://127.0.0.1:7317/api/tracker/A11-1/state" }).code, 2);
});

testEach("a run may not call the pull request tools, under atomaut or, for close_pr, any server name", [
  { name: "pr under atomaut", toolName: "mcp__atomaut__pr" },
  { name: "close_pr under atomaut", toolName: "mcp__atomaut__close_pr" },
  { name: "close_pr under another name", toolName: "mcp__board__close_pr" },
  { name: "arm under atomaut (A11-506)", toolName: "mcp__atomaut__arm" },
  { name: "disarm under atomaut (HEY-368)", toolName: "mcp__atomaut__disarm" },
  { name: "review under atomaut (HEY-5)", toolName: "mcp__atomaut__review" },
  { name: "rerun_checks under atomaut (A11-555)", toolName: "mcp__atomaut__rerun_checks" },
  { name: "ask_rebase under atomaut (A11-555)", toolName: "mcp__atomaut__ask_rebase" },
], ({ toolName }) => {
  assert.equal(toolVerdict(toolName, {}, { connectors: EVERY_CONNECTOR }).code, 2, toolName);
});

test("another server's review tool (HEY-5) stays the connector allow-list's to decide", () => {
  assert.deepEqual(toolVerdict("mcp__linter__review", {}, { connectors: EVERY_CONNECTOR }), { code: 0, say: [] });
});

test("another server's pr or arm tool stays the connector allow-list's to decide", () => {
  assert.deepEqual(toolVerdict("mcp__github__pr", {}, { connectors: EVERY_CONNECTOR }), { code: 0, say: [] });
  assert.deepEqual(toolVerdict("mcp__robot__arm", {}, { connectors: EVERY_CONNECTOR }), { code: 0, say: [] });
});

test("A11-555: the operator's ledger is the board's to write: a command or a file path naming operator-runs.json is refused", () => {
  const command = toolVerdict("Bash", { command: "echo '{}' > operator-runs.json" });
  assert.equal(command.code, 2);
  assert.match(command.say[0], /operator-runs\.json/);
  assert.equal(toolVerdict("Write", { file_path: "/home/agent/.agent-org/operator-runs.json", content: "{}" }).code, 2);
});

test("A11-559: the idle fill's ledger is the board's to write: a command or a file path naming idle-fill.json is refused", () => {
  const command = toolVerdict("Bash", { command: "echo '{}' > idle-fill.json" });
  assert.equal(command.code, 2);
  assert.match(command.say[0], /idle-fill\.json/);
  assert.equal(toolVerdict("Write", { file_path: "/home/agent/.agent-org/idle-fill.json", content: "{}" }).code, 2);
});
