// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `exec` answers from a table; the real-process cases are in the end-to-end file
/**
 * A11-160 (step 6): THE PROCESS THE WORK GATE'S EXECUTOR STARTS. The executor's policy (the memo, the budget, the line told when a call is cut) is core's and tested there; here is the process: `gh`, run to completion
 * or cut at a bound, aimed at a repository, with its stderr let through or captured, and several calls started at once. The first block runs it over an injected `exec`, the second over a stub `gh` that really sleeps.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { callerScript } from "../../../../src/gh-ledger/top-callers.ts";
import type { ExecOptions, ExecResult } from "../../../../src/plugins/manifest.ts";
import { GhFailure } from "../../gh.ts";
import { gateRunner, runGhTogether } from "./gate-runner.ts";
import type { CalledExec, CodedError } from "./gate-runner.types.ts";
import { refusalOf } from "./gate-runner.test.support.ts";

function injected(answer: ExecResult) {
  const called: CalledExec[] = [];
  const told: string[] = [];
  return { called, told, dependencies: { exec: (file: string, commandArguments: readonly string[], options: ExecOptions = {}): ExecResult => { called.push({ file, args: commandArguments, options }); return answer; }, log: (line: string) => { told.push(line); } } };
}

test("a call is `gh` with the bound, aimed by GH_REPO where the caller names a repository and by nothing where it names none", () => {
  const { called, dependencies } = injected({ status: 0, stdout: "answer\n", stderr: "" });
  const run = gateRunner(dependencies, { timeoutMs: 30_000, capture: false });
  assert.equal(run(["pr", "list"]), "answer\n");
  assert.equal(run(["pr", "list"], "o/r"), "answer\n");
  assert.deepEqual(called, [
    { file: "gh", args: ["pr", "list"], options: { timeoutMs: 30_000, killSignal: "SIGKILL", maxBuffer: 32 * 1024 * 1024 } },
    { file: "gh", args: ["pr", "list"], options: { timeoutMs: 30_000, killSignal: "SIGKILL", maxBuffer: 32 * 1024 * 1024, env: { GH_REPO: "o/r" } } },
  ]);
});

test("a failed call throws what `execFileSync` threw: the status, stderr and stdout, and a message that holds the command and what gh printed (a reader tests for `HTTP 404` in it)", () => {
  const { dependencies } = injected({ status: 1, stdout: "partial", stderr: "gh: Not Found (HTTP 404)\n" });
  const run = gateRunner(dependencies, { timeoutMs: 1, capture: true });
  const error = refusalOf(() => run(["api", "x"]));
  assert.ok(error instanceof GhFailure);
  assert.deepEqual([error.status, error.stderr, error.stdout], [1, "gh: Not Found (HTTP 404)\n", "partial"]);
  assert.match(error.message, /^Command failed: gh api x\ngh: Not Found \(HTTP 404\)/);
  assert.equal((error as CodedError).code, undefined, "a refusal that is not a timeout carries no timeout code");
});

test("a call that hit the bound throws with code ETIMEDOUT, the refusal every reader turns into null for its own lane, and says the signal that stopped it and nothing on stderr", () => {
  const { dependencies } = injected({ status: null, stdout: "", stderr: "spawnSync gh ETIMEDOUT", spawnError: "spawnSync gh ETIMEDOUT", signal: "SIGKILL" });
  const refusal = refusalOf(() => gateRunner(dependencies, { timeoutMs: 400, capture: true })(["pr", "list"]));
  assert.deepEqual([refusal.code, refusal.status, refusal.signal, refusal.stderr, refusal.message], ["ETIMEDOUT", null, "SIGKILL", "", "spawnSync gh ETIMEDOUT"],
    "no stderr of its own, so the reader's own line says `gh was stopped by SIGKILL`, as it did when execFileSync threw it");
});

test("a gh that could not start throws its spawn error with that error's code; one stopped by a signal says which command failed and what it printed", () => {
  const { dependencies: missing } = injected({ status: null, stdout: "", stderr: "spawnSync gh ENOENT", spawnError: "spawnSync gh ENOENT", signal: null });
  assert.deepEqual([refusalOf(() => gateRunner(missing, { timeoutMs: 1, capture: true })(["x"])).code, refusalOf(() => gateRunner(missing, { timeoutMs: 1, capture: true })(["x"])).message], ["ENOENT", "spawnSync gh ENOENT"]);
  const { dependencies: killed } = injected({ status: null, stdout: "", stderr: "half a line", signal: "SIGTERM" });
  const refusal = refusalOf(() => gateRunner(killed, { timeoutMs: 1, capture: true })(["pr", "list"]));
  assert.deepEqual([refusal.status, refusal.signal, refusal.stderr, refusal.message], [null, "SIGTERM", "half a line", "Command failed: gh pr list\nhalf a line"]);
});

test("what gh prints on stderr goes through to this process's own unless the call is captured (a read whose refusal is an answer the caller handles); the spawn error of a cut call is not gh's and is not echoed", () => {
  const cut = injected({ status: null, stdout: "", stderr: "spawnSync gh ETIMEDOUT", spawnError: "spawnSync gh ETIMEDOUT", signal: "SIGKILL" });
  refusalOf(() => gateRunner(cut.dependencies, { timeoutMs: 1, capture: false })(["pr", "list"]));
  assert.deepEqual(cut.told, []);
  const letThrough = injected({ status: 0, stdout: "x", stderr: "warning: a thing\n" });
  gateRunner(letThrough.dependencies, { timeoutMs: 1, capture: false })(["pr", "list"]);
  assert.deepEqual(letThrough.told, ["warning: a thing"]);
  const captured = injected({ status: 0, stdout: "x", stderr: "warning: a thing\n" });
  gateRunner(captured.dependencies, { timeoutMs: 1, capture: true })(["pr", "list"]);
  assert.deepEqual(captured.told, []);
});

test("a batch is ONE `node` with the worker's text, the calls as JSON and the bound; its answers are parsed in order, and a batch that did not finish THROWS", () => {
  const { called, dependencies } = injected({ status: 0, stdout: JSON.stringify([{ stdout: "a" }, { failed: true, stdout: "", stderr: "slow", status: null, code: "ETIMEDOUT" }]), stderr: "" });
  const calls = [{ args: ["a"], repo: undefined }, { args: ["b"], repo: "o/r" }];
  const answers = runGhTogether(dependencies, { calls, env: { PATH: "/stub", GONE: undefined }, callMs: 500, graceMs: 5_000, maxBuffer: 1024 });
  assert.deepEqual(answers, [{ stdout: "a" }, { failed: true, stdout: "", stderr: "slow", status: null, code: "ETIMEDOUT" }]);
  const [call] = called;
  assert.equal(call.file, process.execPath);
  assert.equal(call.args[0], "-e");
  assert.ok(String(call.args[1]).startsWith("/* work-gate.ts runBatch */\n"), "the worker names its script on its first line (#4148): the ledger reads it there");
  assert.match(String(call.args[1]), /maxBuffer: 1024, timeout: Number\(process\.argv\[2\]\), killSignal: "SIGKILL"/);
  assert.deepEqual([call.args[2], call.args[3], call.options], [JSON.stringify(calls), "500", { timeoutMs: 5_500, killSignal: "SIGKILL", maxBuffer: 1024, env: { PATH: "/stub" } }]);
  const dead = injected({ status: null, stdout: "", stderr: "spawnSync node ETIMEDOUT", spawnError: "spawnSync node ETIMEDOUT", signal: "SIGKILL" });
  const refusal = refusalOf(() => runGhTogether(dead.dependencies, { calls, env: {}, callMs: 1, graceMs: 1, maxBuffer: 1 }));
  assert.deepEqual([refusal.message, refusal.code], ["the batch of 2 gh calls did not finish: spawnSync node ETIMEDOUT", "ETIMEDOUT"]);
  const noisy = injected({ status: 0, stdout: "[]", stderr: "(node:1) Warning: a thing\n" });
  runGhTogether(noisy.dependencies, { calls: [], env: {}, callMs: 1, graceMs: 1, maxBuffer: 1 });
  assert.deepEqual(noisy.told, ["(node:1) Warning: a thing"], "what the worker printed on stderr goes through, as it did when it was inherited");
});

test("#4148: the batch worker NAMES ITSELF to the ledger (the 852 calls that read /usr/bin/node): the first line of its text is where the wrapper's cut command line finds a script", () => {
  const { called, dependencies } = injected({ status: 0, stdout: "[]", stderr: "" });
  runGhTogether(dependencies, { calls: [], env: {}, callMs: 1, graceMs: 1, maxBuffer: 1 });
  const cmdline = `/usr/bin/node -e ${String(called[0].args[1]).replaceAll(/\s+/g, " ")}`.slice(0, 160);
  assert.equal(callerScript(cmdline), "work-gate.ts");
  assert.equal(callerScript("/usr/bin/node -e const { execFile } = require(\"node:child_process\"); const one"), "/usr/bin/node", "the control: without the name it IS the unnamed caller");
});
