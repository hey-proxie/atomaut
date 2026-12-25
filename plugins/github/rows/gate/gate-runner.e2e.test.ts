// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `exec` answers from a table, and the real-process cases put a stub `gh` first on PATH: the real one is never reached
/**
 * A11-160 (step 6): THE PROCESS THE WORK GATE'S EXECUTOR STARTS. The executor's policy (the memo, the budget, the line told when a call is cut) is core's and tested there; here is the process: `gh`, run to completion
 * or cut at a bound, aimed at a repository, with its stderr let through or captured, and several calls started at once. The first block runs it over an injected `exec`, the second over a stub `gh` that really sleeps.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../../src/lib/temporary-fixture.ts";
import { realExec } from "../../../../src/plugins/real-seams.ts";
import type { CodedError, CodedRefusal, StubbedBody } from "./gate-runner.types.ts";
import { gateRunner, runGhTogether } from "./gate-runner.ts";
import { refusalOf } from "./gate-runner.test.support.ts";

const BOUND_MS = 400;
const SLACK_MS = 5_000;

/**
 * Runs `body` with a stub `gh` first on PATH. `exec sleep` replaces the shell, so the kill reaches the sleeper and not an orphan holding the pipe.
 * @param script the shell script the stub `gh` runs
 * @param body what runs while the stub is first on PATH
 */
function withStub<T>(script: string, body: StubbedBody<T>): T {
  const directory = temporaryDirectory("gate-runner-");
  const outerPath = process.env.PATH;
  try {
    return runWithStub(directory, script, body);
  } finally {
    process.env.PATH = outerPath;
  }
}

/** Writes the stub `gh` that runs `script` into `directory`, puts `directory` first on PATH, and runs `body`. */
function runWithStub<T>(directory: string, script: string, body: StubbedBody<T>): T {
  writeFileSync(join(directory, "gh"), `#!/bin/sh\n${script}\n`);
  chmodSync(join(directory, "gh"), 0o755);
  process.env.PATH = `${directory}:${process.env.PATH}`;
  return body();
}

test("a `gh` that never returns ends at the bound with ETIMEDOUT, while one that answers inside it is returned and one that is refused keeps its status", () => {
  withStub(`case "$1" in\n  hang) exec sleep 60 ;;\n  ok) echo answered ;;\n  *) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;\nesac`, () => {
    const run = gateRunner({ exec: realExec, log: () => undefined }, { timeoutMs: BOUND_MS, capture: true });
    const began = Date.now();
    const refusal = (() => { try { run(["hang"]); } catch (error) { return error as CodedError; } })();
    const tookMs = Date.now() - began;
    assert.equal(refusal?.code, "ETIMEDOUT");
    assert.ok(tookMs >= BOUND_MS && tookMs < BOUND_MS + SLACK_MS, `ended at the bound, not at the sleeper's minute: ${tookMs} ms`);
    assert.equal(run(["ok"]), "answered\n");
    const refused = (() => { try { run(["nope"]); } catch (error) { return error as CodedRefusal; } })();
    assert.deepEqual([refused?.status, refused?.code], [1, undefined]);
  });
});

test("a `gh` that IGNORES the polite request to stop is killed at the bound all the same (SIGKILL, not SIGTERM)", { timeout: 20_000 }, () => {
  withStub(`exec ${process.execPath} -e "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"`, () => {
    const began = Date.now();
    const refusal = refusalOf(() => gateRunner({ exec: realExec, log: () => undefined }, { timeoutMs: BOUND_MS, capture: true })(["hang"]));
    assert.equal(refusal.code, "ETIMEDOUT");
    assert.equal(refusal.signal, "SIGKILL");
    assert.ok(Date.now() - began < BOUND_MS + SLACK_MS, "ended at the bound, not when the stub chose to stop");
  });
});

test("a batch whose first call stalls ends at about the bound and the second call's answer is intact; a cut call answers as a refused one", () => {
  withStub(`if [ "$1" = stall ]; then echo "slow" >&2; exec sleep 30; fi\necho "$1"`, () => {
    const began = Date.now();
    const [cut, fine] = runGhTogether({ exec: realExec, log: () => undefined }, { calls: [{ args: ["stall"], repo: undefined }, { args: ["fine"], repo: undefined }], env: { ...process.env, GH_REPO: "" }, callMs: BOUND_MS, graceMs: 5_000, maxBuffer: 1024 * 1024 });
    assert.ok(Date.now() - began < 10_000, "the batch waited for the bound, not for the sleeper");
    assert.deepEqual(fine, { stdout: "fine\n" });
    assert.ok("failed" in cut);
    assert.deepEqual([cut.status, cut.code, cut.stderr], [null, "ETIMEDOUT", "slow\n"]);
  });
});
