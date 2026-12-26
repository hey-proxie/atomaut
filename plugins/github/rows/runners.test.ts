// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `exec` and `execAsync` answer from a table; the real-process cases are in the end-to-end file
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ExecOptions, ExecResult } from "../../../src/plugins/manifest.ts";
import { GhFailure } from "../gh.ts";
import { asyncRunnerWith, answeringRunnerWith, runnerWith } from "./runners.ts";
import type { CalledExec, NodeErrorCode } from "./runners.types.ts";

const refuseComment = (arguments_: readonly string[]) => { if (arguments_.includes("comment")) throw new Error("chairman-watch reads only"); };

function injected(answer: ExecResult, environment: Record<string, string | undefined> = {}) {
  const called: CalledExec[] = [];
  const told: string[] = [];
  const answerWith = (file: string, arguments_: readonly string[], options: ExecOptions = {}): ExecResult => { called.push({ file, args: arguments_, options }); return answer; };
  return { called, told, dependencies: { exec: answerWith, execAsync: (file: string, arguments_: readonly string[], options?: ExecOptions) => Promise.resolve(answerWith(file, arguments_, options)), log: (line: string) => { told.push(line); }, env: environment } };
}

test("a runner asks the process for exactly the policy it names, and nothing it does not name", () => {
  const { called, dependencies } = injected({ status: 0, stdout: "answer", stderr: "" }, { GIT_DIR: "/hook/.git", GIT_WORK_TREE: "/hook", HOME: "/h" });
  assert.equal(runnerWith(dependencies)(["issue", "list"]), "answer");
  assert.equal(runnerWith(dependencies, { cwd: "/checkout", maxBuffer: 1024, timeoutMs: 5_000, withoutGitEnv: true })(["pr", "list"]), "answer");
  assert.deepEqual(called, [
    { file: "gh", args: ["issue", "list"], options: {} },
    { file: "gh", args: ["pr", "list"], options: { timeoutMs: 5_000, maxBuffer: 1024, cwd: "/checkout", withoutEnv: ["GIT_DIR", "GIT_WORK_TREE"] } },
  ]);
});

test("a guard that throws stops the call before a process is started, whichever runner it is on", async () => {
  const { called, dependencies } = injected({ status: 0, stdout: "x", stderr: "" });
  assert.throws(() => runnerWith(dependencies, { guard: refuseComment })(["issue", "comment", "1"]), /reads only/);
  await assert.rejects(() => asyncRunnerWith(dependencies, { guard: refuseComment })(["issue", "comment", "1"]), /reads only/);
  assert.throws(() => answeringRunnerWith(dependencies, { guard: refuseComment })(["issue", "comment", "1"]), /reads only/);
  assert.deepEqual(called, [], "no process was started for a refused argument list");
  assert.equal(runnerWith(dependencies, { guard: refuseComment })(["issue", "view", "1"]), "x", "an argument list the guard admits runs");
});

test("what gh printed on stderr goes through unless the caller keeps it, on a success and on a failure alike; a failure throws what execFileSync threw", () => {
  const { dependencies, told } = injected({ status: 1, stdout: "partial", stderr: "gh: Not Found (HTTP 404)\n" });
  assert.throws(() => runnerWith(dependencies)(["api", "x"]), (error: unknown) => error instanceof GhFailure && error.status === 1 && error.stdout === "partial" && /^Command failed: gh api x\ngh: Not Found/.test(error.message));
  assert.deepEqual(told, ["gh: Not Found (HTTP 404)"], "the line is told once, without its newline");
  assert.throws(() => runnerWith(dependencies, { echo: false })(["api", "x"]), GhFailure);
  assert.deepEqual(told, ["gh: Not Found (HTTP 404)"], "echo: false tells nothing");
});

test("a call that was cut or could not start carries the spawn error's code, which a caller that keeps a budget tests for", () => {
  const cut = injected({ status: null, stdout: "", stderr: "spawnSync gh ETIMEDOUT", spawnError: "spawnSync gh ETIMEDOUT", signal: "SIGTERM" });
  assert.throws(() => runnerWith(cut.dependencies, { timeoutMs: 1 })(["api", "x"]), (error: unknown) => (error as NodeErrorCode).code === "ETIMEDOUT");
  const absent = injected({ status: null, stdout: "", stderr: "spawnSync gh ENOENT", spawnError: "spawnSync gh ENOENT" });
  assert.throws(() => runnerWith(absent.dependencies)(["api", "x"]), (error: unknown) => (error as NodeErrorCode).code === "ENOENT");
});

test("the async runner resolves with the text and rejects with the same error the sync runner throws", async () => {
  const ok = injected({ status: 0, stdout: "text", stderr: "" });
  assert.equal(await asyncRunnerWith(ok.dependencies, { timeoutMs: 60_000, maxBuffer: 64_000_000 })(["issue", "view", "1"]), "text");
  assert.deepEqual(ok.called[0]!.options, { timeoutMs: 60_000, maxBuffer: 64_000_000 });
  const failed = injected({ status: 1, stdout: "", stderr: "gh: Label does not exist (HTTP 404)\n" });
  await assert.rejects(() => asyncRunnerWith(failed.dependencies, { echo: false })(["api", "x"]), (error: unknown) => error instanceof GhFailure && /Label does not exist/.test((error as GhFailure).stderr));
});

test("the answering runner never throws: it answers the status and what was printed, the spawn error where there was one, and hands its input on", () => {
  const exited = injected({ status: 1, stdout: "headers", stderr: "gh: HTTP 304" });
  assert.deepEqual(answeringRunnerWith(exited.dependencies)(["api", "-i", "p"], { input: "the body" }), { status: 1, stdout: "headers", stderr: "gh: HTTP 304" });
  assert.deepEqual(exited.called[0]!.options, { input: "the body" });
  const absent = injected({ status: null, stdout: "", stderr: "spawnSync gh ENOENT", spawnError: "spawnSync gh ENOENT" });
  assert.deepEqual(answeringRunnerWith(absent.dependencies)(["api"]), { status: null, stdout: "", stderr: "spawnSync gh ENOENT", error: "spawnSync gh ENOENT" });
});

test("a runner that names no bound passes none on, so the process's own default of ten minutes applies (A11-160, step 9)", () => {
  const { called, dependencies } = injected({ status: 0, stdout: "answer", stderr: "" });
  runnerWith(dependencies, {})(["api", "graphql"]);
  assert.equal(called[0]!.options.timeoutMs, undefined, "no bound is named, so none is passed on");
  const source = readFileSync(new URL("../../../src/plugins/real-seams.ts", import.meta.url), "utf8");
  assert.match(source, /const DEFAULT_EXEC_MS = 600_000;/);
  assert.match(source, /options\.timeoutMs \?\? DEFAULT_EXEC_MS/);
});
