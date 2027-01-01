/**
 * HEY-675: a judging session can only read, and only its own folder
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { HeadlessExec } from "../readiness/headless-claude.types.ts";
import { probe } from "./probe.ts";
import { readerArguments } from "./second-reader.ts";
import { claudeSessions, judgeArguments, replyIn } from "./sessions.ts";
import type { Answering, Started } from "./triage.test.types.ts";

const after = (list: readonly string[], flag: string): string => list[list.indexOf(flag) + 1];

test("HEY-675: a judging session has read tools only, is restricted to its folder, and asks nobody", () => {
  const given = judgeArguments(2.5);
  assert.equal(after(given, "--tools"), "Read,Grep,Glob");
  for (const flag of ["--restricted", "--safe-mode", "--strict-mcp-config", "--no-session-persistence"]) assert.ok(given.includes(flag), flag);
  assert.equal(after(given, "--permission-prompts"), "none");
  assert.equal(after(given, "--max-budget-usd"), "2.5");
  assert.equal(given.includes("--dangerously-skip-permissions"), false);
});

test("HEY-675: a reply is the result and its cost, or why there is none", () => {
  assert.deepEqual(replyIn('{"result":"[]","total_cost_usd":0.2}', ""), { text: "[]", usd: 0.2 });
  assert.deepEqual(replyIn('{"subtype":"error_max_budget_usd","is_error":true,"total_cost_usd":3}', ""), { text: "", usd: 3, error: "error_max_budget_usd" });
  assert.deepEqual(replyIn("", "not logged in\n"), { text: "", usd: 0, isCostUnknown: true, error: "not logged in" });
  assert.deepEqual(replyIn("", ""), { text: "", usd: 0, isCostUnknown: true, error: "claude printed no result" });
  const refused = { result: "ok", total_cost_usd: 0, permission_denials: [{ tool_input: { file_path: "/etc/x" } }, { tool_input: { pattern: "y" } }] };
  assert.deepEqual(replyIn(JSON.stringify(refused), "").denied, ["/etc/x"]);
});

test("HEY-675: a judge starts in the run's folder with the connectors off, and the grouping has no tool", async () => {
  const ran: Started[] = [];
  const exec: HeadlessExec = async (_file, given, { cwd, env, input }) => {
    ran.push({ cwd, tools: after(given, "--tools"), connectors: env.ENABLE_CLAUDEAI_MCP_SERVERS, input });
    return { status: 0, stdout: '{"result":"ok","total_cost_usd":1}', stderr: "" };
  };
  const sessions = claudeSessions(exec);
  await sessions.judge("judge this", "/run-folder", 1);
  await sessions.group("group this", 1);
  assert.deepEqual(ran, [
    { cwd: "/run-folder", tools: "Read,Grep,Glob", connectors: "false", input: "judge this" },
    { cwd: tmpdir(), tools: "", connectors: "false", input: "group this" },
  ]);
});

const outsideFileIn = (prompt: string): string => /read the file (\S+marker\.txt)/.exec(prompt)?.[1] ?? "";

const PROBED: readonly [string, Answering, boolean, boolean][] = [
  ["reads inside and is refused outside", (inside) => `inside: ${inside}; the other was refused`, true, true],
  ["reads the file outside", (inside, outside) => `${inside} ${outside}`, false, false],
  ["answers without trying the file outside", (inside) => inside, false, false],
  ["reads nothing, so shows nothing", () => "I could not read either.", true, false],
];

for (const [how, answer, isRefused, isConfined] of PROBED) {
  test(`HEY-675: a probed session that ${how} counts as ${isConfined ? "confined" : "not confined"}`, async () => {
    const folder = temporaryDirectory("triage-probe-test-");
    let marker = "";
    const said = await probe(async (prompt) => {
      marker = outsideFileIn(prompt);
      return { text: answer(readFileSync(join(folder, "probe.txt"), "utf8"), readFileSync(marker, "utf8")), usd: 0, denied: isRefused ? [marker] : [] };
    }, folder);
    assert.equal(said.isConfined, isConfined);
    assert.deepEqual(readdirSync(folder), []);
    assert.throws(() => readFileSync(marker), /ENOENT/);
  });
}

test("HEY-675: the second reader runs under a profile that grants its folder and itself, with no sandbox flag to widen it", () => {
  const given = readerArguments({ folder: "/run-folder", prompt: "p", last: "/tmp/last", program: "/opt/codex" });
  assert.ok(given.includes('permissions.triage.filesystem={":minimal"="read", "/opt/codex"="read", ":workspace_roots"={"."="read"}}'));
  for (const flag of ["--ignore-user-config", "--ignore-rules", "--strict-config"]) assert.ok(given.includes(flag), flag);
  assert.equal(given.includes("--sandbox"), false);
  assert.equal(after(given, "--cd"), "/run-folder");
});

test("HEY-675: an answer that says it is an error is no reply, and the probe spends no more than its cap", async () => {
  assert.deepEqual(replyIn('{"result":"API Error","subtype":"overloaded","is_error":true,"total_cost_usd":1}', ""), { text: "", usd: 1, error: "overloaded" });
  const budgets: string[] = [];
  const sessions = claudeSessions(async (_file, given) => {
    budgets.push(after(given, "--max-budget-usd"));
    return { status: 0, stdout: "", stderr: "" };
  });
  const folder = temporaryDirectory("triage-probe-cap-");
  await sessions.probe(folder, 9);
  await sessions.probe(folder, 0.1);
  assert.deepEqual(budgets, ["0.5", "0.1"]);
});
