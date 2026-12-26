// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `exec` and `execAsync` answer from a table, and the real-process cases put a stub `gh` first on PATH: the real one is never reached
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExecOptions } from "../../../src/plugins/manifest.ts";
import { realExec, realExecAsync } from "../../../src/plugins/real-seams.ts";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { GhFailure } from "../gh.ts";
import { asyncRunnerWith, answeringRunnerWith, runnerWith } from "./runners.ts";
import type { NodeErrorCode, StubGhOptions } from "./runners.types.ts";

const realDependencies = (environment: Record<string, string>) => ({ exec: (file: string, arguments_: readonly string[], options?: ExecOptions) => realExec(file, arguments_, { ...options, env: { ...environment, ...options?.env } }),
  execAsync: (file: string, arguments_: readonly string[], options?: ExecOptions) => realExecAsync(file, arguments_, { ...options, env: { ...environment, ...options?.env } }), log: () => undefined, env: environment });

test("REAL SEAMS: the process runs in the directory asked with the hook's git variables taken off; a body goes on standard input and not in an argument", () => {
  const gh = stubGh("ok");
  try {
    assertDirectoryAndInputAreReal(gh, temporaryDirectory("runners-cwd-"));
  } finally {
    gh.done();
  }
});

/** Asserts that `gh`, the stub, ran in the directory `here` with no git variable of the hook's, and that a body went to it on standard input and not in an argument. */
function assertDirectoryAndInputAreReal(gh: ReturnType<typeof stubGh>, here: string): void {
  assert.equal(runnerWith(realDependencies(gh.env), { cwd: here, withoutGitEnv: true, echo: false })(["api", "x"]).trim(), "ok");
  assert.equal(answeringRunnerWith(realDependencies(gh.env), { echo: false })(["issue", "comment", "928", "--repo", "o/r", "--body-file", "-"], { input: "a body with a secret-looking 192.0.2.1 in it" }).status, 0);
  const log = gh.read();
  assert.match(log, /args: api x\ncwd: .*runners-cwd-.*\ngit: unset/, "the checkout is the directory and the hook's GIT_DIR is not seen");
  assert.match(log, /args: issue comment 928 --repo o\/r --body-file -\n/);
  assert.match(log, /stdin: a body with a secret-looking 192\.0\.2\.1 in it\n/);
  assert.ok(!/args:.*secret-looking/.test(log), "the body is not in the argument list");
}

test("REAL SEAMS: a call that runs past its bound is cut, and the async runner does not hold the event loop while it runs", async () => {
  const gh = stubGh("late", { sleepSeconds: 5 });
  try {
    await assertBoundCutsAndLoopRuns(gh);
  } finally {
    gh.done();
  }
});

/** Asserts that the sync runner cuts the call of the slow stub `gh` at its bound, and that the async runner does so while the event loop keeps ticking. */
async function assertBoundCutsAndLoopRuns(gh: ReturnType<typeof stubGh>): Promise<void> {
  assert.throws(() => runnerWith(realDependencies(gh.env), { timeoutMs: 300, echo: false })(["api", "x"]), (error: unknown) => (error as NodeErrorCode).code === "ETIMEDOUT");
  let ticked = 0;
  const timer = setInterval(() => { ticked += 1; }, 20);
  await assert.rejects(() => asyncRunnerWith(realDependencies(gh.env), { timeoutMs: 400, echo: false })(["api", "y"]), (error: unknown) => (error as NodeErrorCode).code === "ETIMEDOUT");
  clearInterval(timer);
  assert.ok(ticked >= 3, `the event loop ran while the call was out (${ticked} ticks)`);
}

test("REAL SEAMS: a failed async call rejects with what gh printed on stderr and the status, so a caller that tests for a message in it finds it", async () => {
  const gh = stubGh("gh: Label does not exist (HTTP 404)", { exitCode: 1 });
  try {
    await assert.rejects(() => asyncRunnerWith(realDependencies(gh.env), { echo: false })(["api", "--method", "DELETE", "x"]),
      (error: unknown) => error instanceof GhFailure && error.status === 1 && /Label does not exist/.test(error.stderr));
  } finally {
    gh.done();
  }
});

test("REAL SEAMS: a child that printed more than its buffer is reported as out of room and not as a timeout; a child stopped by a signal from outside has neither", async () => {
  const gh = stubGh("x".repeat(5000));
  try {
    await assertOutOfRoomAndStoppedReports(gh);
  } finally {
    gh.done();
  }
});

/** Asserts how an async exec of the stub `gh` reports a child that printed more than its buffer, one that ran past its bound, and one that a signal from outside stopped. */
async function assertOutOfRoomAndStoppedReports(gh: ReturnType<typeof stubGh>): Promise<void> {
  const crowded = await realExecAsync("gh", ["api", "x"], { env: gh.env, maxBuffer: 100 });
  assert.equal(crowded.status, null);
  assert.match(crowded.spawnError ?? "", /ENOBUFS/);
  assert.doesNotMatch(crowded.spawnError ?? "", /ETIMEDOUT/);
  await assertSlowChildTimesOut();
  writeFileSync(join(gh.scratch, "bin", "gh"), "#!/bin/sh\nkill -9 $$\n");
  const stopped = await realExecAsync("gh", ["api", "x"], { env: gh.env });
  assert.equal(stopped.status, null);
  assert.equal(stopped.spawnError, undefined, "no spawn error: the child started and was stopped from outside");
  assert.equal(stopped.signal, "SIGKILL");
}

/** Asserts that an async exec of a stub `gh` that sleeps reports the child as timed out when it is cut at 200 ms. */
async function assertSlowChildTimesOut(): Promise<void> {
  const slow = stubGh("late", { sleepSeconds: 5 });
  try {
    const result = await realExecAsync("gh", ["api", "x"], { env: slow.env, timeoutMs: 200 });
    assert.match(result.spawnError ?? "", /ETIMEDOUT/);
  } finally {
    slow.done();
  }
}

/**
 * A directory with a `gh` first on PATH that records its arguments, its directory and its standard input, and answers `answer`.
 * @param answer the text the stub `gh` prints
 * @param options how the stub `gh` ends and how long it sleeps
 * @param options.exitCode the status the stub `gh` exits with, 0 by default
 * @param options.sleepSeconds the seconds the stub `gh` sleeps before it answers, 0 by default
 */
function stubGh(answer: string, { exitCode = 0, sleepSeconds = 0 }: StubGhOptions = {}) {
  const scratch = temporaryDirectory("runners-test-");
  mkdirSync(join(scratch, "bin"));
  const log = join(scratch, "log");
  writeFileSync(join(scratch, "bin", "gh"), ["#!/bin/sh", `echo "args: $*" >> "${log}"`, `echo "cwd: $(pwd)" >> "${log}"`, `echo "git: \${GIT_DIR:-unset}" >> "${log}"`,
    `case "$*" in *"--body-file -"*) printf 'stdin: ' >> "${log}"; cat >> "${log}"; echo >> "${log}";; esac`, sleepSeconds > 0 ? `exec sleep ${sleepSeconds}` : ":", exitCode === 0 ? `echo '${answer}'` : `echo '${answer}' >&2`, `exit ${exitCode}`].join("\n"));
  chmodSync(join(scratch, "bin", "gh"), 0o755);
  const environment = { PATH: `${join(scratch, "bin")}:${process.env.PATH}`, GIT_DIR: "/not/a/repo" };
  return { scratch, log, env: environment, read: () => (existsSync(log) ? readFileSync(log, "utf8") : ""), done: () => rmSync(scratch, { recursive: true, force: true }) };
}
