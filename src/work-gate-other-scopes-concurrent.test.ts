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
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV, stateEntryPath } from "./host/host-config.ts";
import { temporaryDirectoryForFile } from "./lib/tmp-fixture.ts";
import { homeProjectDeclaration } from "./project/project-config.ts";
import { BATCH_MAX_CALLS, readWithFirstWaveTogether, runBatch } from "./work-gate/reads/read-memo-and-exit.ts";
import { readElsewherePrs } from "./work-gate/reads.ts";
import { readOtherScopes } from "./work-gate.ts";
import { readScopeTrunkRed } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { scopesOf } from "./work-gate/vocabulary.ts";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { askingRunFirst, standIn } from "./plugins/fakes/waves.test.support.ts";
import { trunkRunsKey } from "./plugins/fakes/code-host-queue.ts";
import { trunkOfCodeRepository } from "./trunk/trunk-red.ts";
import { compareCodeUnits } from "./lib/code-unit-order.ts";
import type { Answer, Call, FailedAnswer, RefusalOf, RunFunction, ThrownGhError } from "./work-gate-other-scopes-concurrent.types.ts";

/**
 * The fake code host the reads are served by. A repository whose workflow the world does not hold answers 404 and is then never asked again, so each one is given a workflow with no run yet.
 */
const hostState = { host: createFakeCodeHost() };
beforeEach(() => {
  hostState.host = askingRunFirst(createFakeCodeHost(), { newestMergedPulls: () => standIn("newestMergedPulls"), trunkRunsOf: (request) => standIn("trunkRunsOf", request.repo, request.workflow, request.eventFilter) });
  for (const { key, code } of OTHER_CODE) {
    const source = trunkOfCodeRepository(key, code!.repo);
    for (const filter of eventFiltersOrNull(source.eventFilters)) hostState.host.rowsWorld.tail.queue.trunkRuns.set(trunkRunsKey(code!.repo, source.workflow, filter), []);
  }
  substituteCodeHost(hostState.host);
});
afterEach(() => forgetActivation());
const OPEN_LIST = "fake-open-pull-list";

/**
 * The event filters of a workflow, or one null filter when it has none, so the workflow is still asked once.
 * @param filters the event filters the workflow has
 */
function eventFiltersOrNull<T>(filters: readonly T[]): (T | null)[] {
  return filters.length === 0 ? [null] : [...filters];
}

/**
 * The state directory is this file's own, because `readTrunkRed` remembers a missing workflow for a day: a host's markers would change the call count this file checks.
 */
const STATE =temporaryDirectoryForFile("other-scopes-state-");
writeFileSync(join(STATE, SHADOW_COPY_MARKER), "");
const SHADOW_BEFORE = process.env[SHADOW_STATE_DIR_ENV];
process.env[SHADOW_STATE_DIR_ENV] = STATE;
after(() => {
  if (SHADOW_BEFORE === undefined) delete process.env[SHADOW_STATE_DIR_ENV];
  else process.env[SHADOW_STATE_DIR_ENV] = SHADOW_BEFORE;
});

const OTHERS = scopesOf([homeProjectDeclaration()]).filter((scope) => scope.key !== "");
const OTHER_CODE = OTHERS.filter((scope) => scope.code !== null);
const prOf = (repository: string) => ({ number: repository.length, isDraft: false, headRefOid: "abc", statusCheckRollup: [], author: { login: "x" }, comments: [], labels: [],
  files: [], changedFiles: 0, body: "", reviewDecision: "" });

const OTHER_READ = "fake:other";
const failingRepository = (repository: string) => (call: Call) => call.repo === repository && call.args[0] === OPEN_LIST;

/**
 * The `run` the gate hands its readers: one call at a time, noted, and refusing the calls `isRefused` names the way `execFileSync` throws.
 * @param seen the calls made so far, in order; each call is appended here
 * @param isRefused whether a call is refused
 */
function sequentialRun(seen: Call[], isRefused: RefusalOf = () => false): RunFunction {
  return (commandArguments, repository) => {
    seen.push({ args: commandArguments, repo: repository });
    if (isRefused({ args: commandArguments, repo: repository })) throw Object.assign(new Error("Command failed: gh"), { status: 1, stderr: "refused", stdout: "" });
    return answerOf({ args: commandArguments, repo: repository });
  };
}
/**
 * What the runner answers per call: the open list is one pull request named for its repository, so a lane that reads another repository's answer is visible; anything else is empty.
 * @param call the call as the reader made it
 * @param call.args the arguments of the `gh` call
 * @param call.repo the repository the call is aimed at
 */
function answerOf({ args, repo: repository = "primary" }: Call): string {
  if (args[0] === OPEN_LIST) return JSON.stringify([prOf(repository)]);
  return "[]";
}

/**
 * A batch that answers as `answerOf` does and notes every call it was handed, one entry per BATCH.
 * @param batches every batch handed in, one entry per batch
 * @param isRefused whether a call is refused
 */
function fakeBatch(batches: Call[][], isRefused: RefusalOf = () => false) {
  return (calls: Call[]): Answer[] => {
    batches.push(calls);
    return calls.map((call) => (isRefused(call) ? { failed: true as const, stdout: "", stderr: "refused", status: 1 } : { stdout: answerOf(call) }));
  };
}

/**
 * The trunk reads of every other repository, in one pass of the run.
 * @param run the run the reads are made through
 */
function readOtherTrunks(run: RunFunction) {
  return OTHERS.map((scope) => readScopeTrunkRed(scope, run));
}

/**
 * Two open-list reads of the same run, for the batch that is asked for them.
 * @param run the run the reads are made through
 */
function readTwoOpenLists(run: RunFunction) {
  return [run([OPEN_LIST], "a"), run([OPEN_LIST], "b")];
}

/** A batch that throws, as a batch the host cannot start does. */
function throwingBatch(): never {
  throw new Error("no node");
}

/**
 * A reader that throws when its rehearsal is answered with the empty list.
 * @param run the run the reader is handed
 */
function failsOnEmptyRead(run: RunFunction) {
  if (run([OPEN_LIST], "a") === "[]") throw new Error("empty is not allowed");
  return "read";
}

test("POSITIVE CONTROL: the declaration holds at least two other code repositories, so 'together' is not one call", () => {
  assert.ok(OTHER_CODE.length >= 2, `the declared other code repositories: ${OTHER_CODE.map((scope) => scope.key).join(", ")}`);
});

test("POSITIVE CONTROL: the trunk markers are read from this file's own state directory, so the host's are not (agent-org#1147)", () => {
  assert.equal(stateEntryPath(""), STATE);
});

test("CONTROL: a run handed in is not batched -- its calls arrive one at a time, as before", () => {
  const seen: Call[] = [];
  const lanes = readOtherScopes(sequentialRun(seen));
  assert.ok(seen.length >= OTHER_CODE.length, "every other repository's first read reached the run");
  assert.deepEqual(lanes.map(({ scope }) => scope.key), OTHERS.map((scope) => scope.key));
});

test("CONTROL: a plain run makes ONE pass over the reader -- no rehearsal runs it a second time", () => {
  let passes = 0;
  readWithFirstWaveTogether((run) => { passes += 1; return [run([OPEN_LIST], "a"), run([OPEN_LIST], "b")]; }, { run: sequentialRun([]) });
  assert.equal(passes, 1);
});

test("a refused call replays as the throw `execFileSync` made: its status, stderr and message reach the reader", () => {
  const seen: unknown[] = [];
  readWithFirstWaveTogether((run) => {
    try { return run([OPEN_LIST], "a") + run([OTHER_READ], "b"); } catch (error) { seen.push(error); return ""; }
  }, { run: sequentialRun([]), batch: fakeBatch([], failingRepository("a")) });
  const thrown = seen[0] as Error & ThrownGhError;
  assert.equal(thrown.status, 1);
  assert.equal(thrown.stderr, "refused");
  assert.match(thrown.message, /^Command failed: gh fake-open-pull-list/);
});

test("the first reads of every other repository arrive in ONE batch, and the lanes are what the one-at-a-time read returned", () => {
  const seen: Call[] = [];
  const sequential = readOtherScopes(sequentialRun(seen));
  const batches: Call[][] = [];
  const through: Call[] = [];
  const batched = readOtherScopes(sequentialRun(through), fakeBatch(batches));
  assert.equal(batches.length, 1, "ONE batch");
  assert.deepEqual(through, [], "and nothing the rehearsal named reached the run on its own");
  assert.equal(batches[0].length, seen.length, "every call the one-at-a-time read made went in it");
  assert.deepEqual(batches[0].filter((call) => call.args[0] === OPEN_LIST).map((call) => call.repo ?? "").toSorted(compareCodeUnits), OTHER_CODE.map((scope) => scope.code!.repo).toSorted(compareCodeUnits),
    "an open list per other code repository, each aimed at its own");
  assert.deepEqual(batched, sequential);
});

test("the merged lists of the other repositories go out together too, and the result is the one-at-a-time result", () => {
  hostState.host.rowsWorld.pulls.set(77, { number: 77, body: "", headRefName: "agent/x", labels: [], isDraft: false, armed: false, merged: true, mergedAt: "2026-10-01T00:00:00Z", createdAt: "2026-10-01T00:00:00Z", comments: [] });
  const sequential = readElsewherePrs(undefined, { run: sequentialRun([]) });
  const batches: Call[][] = [];
  const batched = readElsewherePrs(undefined, { run: sequentialRun([]), known: [], batch: fakeBatch(batches) });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].filter((call) => call.args[0] === "fake:newestMergedPulls").length, OTHER_CODE.length);
  assert.ok(sequential !== undefined && sequential.merged !== null && sequential.merged.length > 0, "the control: the answer is not empty, so equality says something");
  assert.deepEqual(batched, sequential);
});

test("each other repository's `main` is asked in the same wave -- the rehearsal's empty answer does not stop `readTrunkRed`", () => {
  const batches: Call[][] = [];
  const read = readOtherTrunks;
  const batched = readWithFirstWaveTogether(read, { run: sequentialRun([]), batch: fakeBatch(batches) });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].filter((call) => call.args[0] === "fake:trunkRunsOf").length, OTHER_CODE.length * 2, "a push read and a schedule read each (agent-org#539)");
  assert.deepEqual(batched, read(sequentialRun([])));
});

test("a refusal in one repository is that lane's null, beside the others' answers, as it was one at a time", () => {
  const refused = OTHER_CODE[0].code!.repo;
  const sequential = readOtherScopes(sequentialRun([], failingRepository(refused)));
  const batched = readOtherScopes(sequentialRun([]), fakeBatch([], failingRepository(refused)));
  assert.equal(batched.find(({ scope }) => scope.code?.repo === refused)!.read.prs, null);
  assert.ok(batched.some(({ scope, read }) => scope.code?.repo !== refused && read.prs !== null && read.prs.length > 0), "and a neighbour is still read");
  assert.deepEqual(batched, sequential);
});

test("a call the rehearsal did not foresee runs on its own, and an answer is handed out ONCE", () => {
  const through: Call[] = [];
  const batches: Call[][] = [];
  const asked = [OPEN_LIST, OTHER_READ].map((kind) => ({ args: [kind], repo: kind }));
  const read = (run: RunFunction) => {
    const first = asked.map(({ args, repo }) => run(args, repo));
    return [...first, run([OPEN_LIST], asked[0].repo), first[0] === "[]" ? "[]" : run(["fake:later"], asked[0].repo)];
  };
  const answers = readWithFirstWaveTogether(read, { run: sequentialRun(through), batch: fakeBatch(batches) });
  assert.equal(batches[0].length, 2);
  assert.deepEqual(through.map((call) => call.args.join(" ")), [OPEN_LIST, "fake:later"], "the repeat and the unforeseen call are new reads and reach the run");
  assert.deepEqual(answers, [answerOf(asked[0]), answerOf(asked[1]), answerOf(asked[0]), "[]"]);
});

test("a batch that fails, or a reader that throws on the rehearsal, falls back to one at a time and SAYS so", () => {
  const notes: string[] = [];
  const read = readTwoOpenLists;
  assert.deepEqual(readWithFirstWaveTogether(read, { run: sequentialRun([]), batch: throwingBatch, log: (line) => { notes.push(line); } }), read(sequentialRun([])));
  assert.match(notes[0], /could not be batched.*no node/);
  const batches: Call[][] = [];
  assert.equal(readWithFirstWaveTogether(failsOnEmptyRead, { run: (commandArguments, repository) => answerOf({ args: commandArguments, repo: repository }), batch: fakeBatch(batches), log: (line) => { notes.push(line); } }), "read");
  assert.equal(batches.length, 0, "no batch went out for a rehearsal that failed");
  assert.match(notes[1], /threw on the rehearsal's empty answers.*empty is not allowed/);
});

function forgetActivationInFreshDirectory() {
  forgetActivation();
  return mkdtempSync(join(tmpdir(), "batch-"));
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
  try {
    writeBatchStub(directory);
    assertBatchRunsTogether(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
