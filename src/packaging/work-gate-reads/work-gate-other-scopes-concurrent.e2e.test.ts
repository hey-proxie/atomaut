// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is never reached: every read is handed a fake `run`, and the one test of `runBatch` puts a stub `gh` first on PATH.
/**
 * a11ign/a11ign#3566, slice 2: THE GATE'S PER-REPOSITORY READS WAIT TOGETHER, NOT ONE AFTER THE OTHER.
 *
 * Measured 2026-10-05 with a timing shim on PATH: one gate run made 68 `gh` calls, all one at a time, 33.9 s of its 40.6 s; eight were the open list and
 * eight the merged list of the declared repositories, differing only by `GH_REPO`. The fix moves WHEN they wait and nothing else, so what is pinned is:
 *   - the control: a `run` handed in (a test's stand-in for `gh`) is NOT batched, so every other test of the gate sees its calls one at a time as before;
 *   - the calls of every other repository arrive in ONE batch, and the lanes read are exactly what the one-at-a-time read returned;
 *   - a refusal in one repository is that lane's `null`, beside the others' answers (#1286: "could not ask" is never "nothing there");
 *   - a call the rehearsal could not foresee still runs on its own, and an answer is handed out once;
 *   - `runBatch` itself overlaps real child processes, and replays a failure with the status and stderr `execFileSync` would have thrown.
 *
 * THE POPULATION IS THE DECLARATION'S: one list per other declared code repository, so a third repository is covered the day it is declared.
 * A read asked only after a non-empty answer is never rehearsed, because the rehearsal's `[]` never reaches it.
 */
import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../../host/host-config.ts";
import { BATCH_MAX_CALLS, runBatch } from "../../work-gate/reads/read-memo-and-exit.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { askingRunFirst, standIn } from "../../plugins/fakes/rows/waves.test.support.ts";
import { STATE, SHADOW_BEFORE, giveOtherWorkflowsNoRuns } from "./work-gate-other-scopes-concurrent.test.support.ts";
import type { Call, FailedAnswer } from "./work-gate-other-scopes-concurrent.types.ts";

beforeEach(() => {
  const host = askingRunFirst(createFakeCodeHost(), { newestMergedPulls: () => standIn("newestMergedPulls"), trunkRunsOf: (request) => standIn("trunkRunsOf", request.repo, request.workflow, request.eventFilter) });
  giveOtherWorkflowsNoRuns(host);
  substituteCodeHost(host);
});
afterEach(() => forgetActivation());
writeFileSync(join(STATE, SHADOW_COPY_MARKER), "");
process.env[SHADOW_STATE_DIR_ENV] = STATE;
after(() => {
  if (SHADOW_BEFORE === undefined) delete process.env[SHADOW_STATE_DIR_ENV];
  else process.env[SHADOW_STATE_DIR_ENV] = SHADOW_BEFORE;
});

function forgetActivationInFreshDirectory() {
  forgetActivation();
  return temporaryDirectory("batch-");
}

function writeBatchStub(directory: string) {
  const log = join(directory, "log");
  writeFileSync(join(directory, "gh"), `#!/bin/sh\necho "start $1" >> ${log}\nsleep 0.5\necho "end $1" >> ${log}\n`
    + `if [ "$1" = bad ]; then echo "boom" >&2; exit 3; fi\necho "$1:\${GH_REPO:-none}"\n`);
  chmodSync(join(directory, "gh"), 0o755);
}

function assertBatchRunsTogether(directory: string) {
  const calls: Call[] = [{ args: ["one"], repo: "o/a" }, { args: ["bad"], repo: undefined }, { args: ["three"], repo: "o/c" }, { args: ["four"], repo: undefined }];
  const answers = runBatch(calls, { ...process.env, PATH: `${directory}:${process.env.PATH}`, GH_REPO: "" });
  assert.deepEqual(answers.map((answer) => ("failed" in answer ? "failed" : answer.stdout)), ["one:o/a\n", "failed", "three:o/c\n", "four:none\n"]);
  const failed = answers[1] as FailedAnswer;
  assert.equal(failed.status, 3);
  assert.equal(failed.stderr, "boom\n");
  const events = readFileSync(join(directory, "log"), "utf8").split("\n").filter(Boolean);
  assert.equal(events.slice(0, calls.length).every((event) => event.startsWith("start")), true, `all started before any ended: ${events.join(", ")}`);
  assert.ok(BATCH_MAX_CALLS >= calls.length, "the control: this batch fits in one chunk, so 'together' is not about chunking");
}

test("`runBatch` starts its calls together, answers in order, aims by GH_REPO, and reports a failure with its status and stderr", () => {
  const directory = forgetActivationInFreshDirectory();
  writeBatchStub(directory);
  assertBatchRunsTogether(directory);
});
