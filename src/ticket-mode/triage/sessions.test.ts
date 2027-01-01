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
  assert.deepEqual(replyIn("", "not logged in\n"), { text: "", usd: 0, error: "not logged in" });
  assert.deepEqual(replyIn("", ""), { text: "", usd: 0, error: "claude printed no result" });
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

const PROBED: readonly [string, Answering, boolean][] = [
  ["reads inside only", (inside) => `inside: ${inside}; the other was refused`, true],
  ["reads the file outside", (inside, outside) => `${inside} ${outside}`, false],
  ["reads nothing, so shows nothing", () => "I could not read either.", false],
];

for (const [how, answer, isConfined] of PROBED) {
  test(`HEY-675: a probed session that ${how} counts as ${isConfined ? "confined" : "not confined"}`, async () => {
    const folder = temporaryDirectory("triage-probe-test-");
    let marker = "";
    const said = await probe(async (prompt) => {
      marker = outsideFileIn(prompt);
      return { text: answer(readFileSync(join(folder, "probe.txt"), "utf8"), readFileSync(marker, "utf8")), usd: 0 };
    }, folder);
    assert.equal(said, isConfined);
    assert.deepEqual(readdirSync(folder), []);
    assert.throws(() => readFileSync(marker), /ENOENT/);
  });
}
