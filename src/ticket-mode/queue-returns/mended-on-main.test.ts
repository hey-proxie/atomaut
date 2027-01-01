/**
 * HEY-679: a pull request thrown out of the merge queue for a failure the default branch had too gets no round, and goes back once the default branch is mended.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { CiRun } from "../../plugins/contracts/code-host.ts";
import { asked, finishedRun, noRound, NOW, readyPr, removal, removedFrom, REPO, URL, watching } from "../pool-merge-queue/merge-queue-fixture.ts";
import type { FakeHost, SeedHost } from "../pool-merge-queue/merge-queue-fixture.types.ts";
import { causeWords, mainVerdict } from "./causes.ts";
import { mainRedsOf, noteMainReds, RED_GAP_MS, RED_KEPT_MS } from "./main-reds.ts";
import type { Run } from "./mended-on-main.types.ts";
import { loadQueueReturns } from "./store.ts";

const MINUTE = 60_000;
/** When the merge group's run started, before the removal. */
const STARTED = removal(0).at - 30 * MINUTE;
const RED = { passing: [] };
const GREEN = { passing: ["middleware"] };

/** A finished run whose pull request the queue threw out for `middleware`, over a host that says when the run started. `seed` sets main up. */
function thrownOut(seed: SeedHost): Run {
  const run = finishedRun({
    outcome: readyPr, readsRuns: true,
    seed: (host) => {
      startedAt(host, STARTED);
      seed(host);
    },
  });
  run.clock.at = removal(0).at + MINUTE;
  present(run.host.pullAt(URL), "the pull request").queue = removedFrom(removal(0));
  return run;
}

/** Make `host` say that a run it is asked about by its id started at `at`. */
function startedAt(host: FakeHost, at: number): void {
  const readCiRun = async (_repository: string, runId?: number) => (runId === undefined ? null : ({ startedAt: new Date(at).toISOString() }) as CiRun);
  Object.assign(host, { readCiRun });
}

const redOnMain = (host: FakeHost) => host.seedDefaultBranch(REPO, ["middleware"], RED);
const asks = (run: Run) => run.host.stackMerges.requests.length;
const note = (run: Run) => run.entry().queueHeads?.[URL]?.note ?? "";
/** Record that `middleware` was seen red on the main of `run` at `at`. */
const seenRed = (run: Run, at: number) => noteMainReds(run.fixture.settings.stateDir, REPO, { failing: new Set(["middleware"]), passing: null, now: at });

/** Assert that the removal of `run` was answered as the change's own: a rerun of its failed jobs, and no put-back. */
function assertOwn(run: Run): void {
  assert.equal(asks(run), 0);
  assert.equal(asked(run.host, "rerunFailedChecks").length, 1, note(run));
}

test("HEY-679: red on main now gets no round and no hold, the card says what it waits for, and it goes back once main is mended", async () => {
  const run = thrownOut(redOnMain);
  await watching(run.pool);
  await watching(run.pool);
  const reds = await mainRedsOf(run.fixture.settings.stateDir, REPO);
  assert.deepEqual(reds.middleware, [{ first: run.clock.at, last: run.clock.at }], "each read of main records what it saw red, and when");
  assert.match(note(run), /failed in middleware, which the default branch had red too .*; not queued again: it waits for the default branch to mend middleware$/);
  assert.deepEqual([asks(run), asked(run.host, "rerunFailedChecks"), asked(run.host, "holdFromQueue")], [0, [], []]);
  noRound(run);
  run.host.seedDefaultBranch(REPO, [], GREEN);
  await watching(run.pool);
  assert.equal(asks(run), 1);
  assert.match(note(run), /the arm bot was asked to queue it again$/);
  noRound(run);
});

test("HEY-679: a check neither red nor passing on main, or a main not read, is not mended", async () => {
  const run = thrownOut(redOnMain);
  await watching(run.pool);
  run.host.seedDefaultBranch(REPO, [], { passing: [], pending: ["middleware"] });
  await watching(run.pool);
  run.host.readDefaultBranchRed = async () => null;
  run.clock.at += 60 * MINUTE;
  await watching(run.pool);
  assert.equal(asks(run), 0);
  assert.match(note(run), /it waits for the default branch to mend middleware/);
  noRound(run);
});

test("HEY-679: mended before the board looked: a red seen while the head was queued counts", async () => {
  const run = thrownOut((host) => host.seedDefaultBranch(REPO, [], GREEN));
  await seenRed(run, STARTED + MINUTE);
  await watching(run.pool);
  assert.equal(asks(run), 1);
  noRound(run);
});

test("HEY-679: a red seen only before the head was queued, or none at all, leaves the failure to the change", async () => {
  const earlier = thrownOut((host) => host.seedDefaultBranch(REPO, [], GREEN));
  await seenRed(earlier, STARTED - MINUTE);
  await watching(earlier.pool);
  assertOwn(earlier);
  const unseen = thrownOut((host) => host.seedDefaultBranch(REPO, [], GREEN));
  await watching(unseen.pool);
  assertOwn(unseen);
});

test("HEY-679: a failure already answered as the change's own stays so, though main turns red after", async () => {
  const run = thrownOut((host) => host.seedDefaultBranch(REPO, [], GREEN));
  await watching(run.pool);
  redOnMain(run.host);
  await watching(run.pool);
  assert.doesNotMatch(note(run), /default branch/);
  assert.equal(asks(run), 0);
});

test("HEY-679: while main cannot say, nothing is decided, however long; once it says the check passed all along, the failure is the change's own", async () => {
  const run = thrownOut((host) => host.seedDefaultBranch(REPO, [], { passing: [], pending: ["middleware"] }));
  run.clock.at = removal(0).at + 120 * MINUTE;
  await watching(run.pool);
  assert.match(note(run), /whether the default branch has it too cannot be told yet/);
  assert.deepEqual([asks(run), asked(run.host, "rerunFailedChecks")], [0, []]);
  run.host.seedDefaultBranch(REPO, [], GREEN);
  await watching(run.pool);
  assertOwn(run);
});

test("HEY-679: a job only this change fails, beside one main has red, leaves the failure to the change", () => {
  const main = { failing: new Set(["middleware"]), passing: new Set(["ui"]), pending: new Set<string>(), branch: "main" };
  const queued = { from: 10, to: 20 };
  assert.deepEqual(mainVerdict(["middleware", "ui"], { main, reds: {}, queued }), { kind: "own" });
  assert.deepEqual(mainVerdict(["middleware"], { main: { ...main, passing: null }, reds: {}, queued }), { kind: "own" }, "a host that names no passing check can never say mended");
  assert.deepEqual(mainVerdict(["middleware"], { main: { ...main, branch: null, failing: new Set() }, reds: {}, queued }), { kind: "unsure" });
});

test("HEY-679: a red is recorded from when it was first seen to when it was last, until main is seen passing", async () => {
  const directory = temporaryDirectory("main-reds-");
  const look = (now: number, failing: string[], passing: string[] = []) => noteMainReds(directory, REPO, { failing: new Set(failing), passing: new Set(passing), now });
  await look(NOW, ["a"]);
  await look(NOW + 1, ["a"]);
  await look(NOW + 2, []);
  await look(NOW + 3, ["a"]);
  await look(NOW + 4, [], ["a"]);
  await look(NOW + 5, ["a"]);
  assert.deepEqual(await mainRedsOf(directory, REPO), { a: [{ first: NOW, last: NOW + 3, over: true }, { first: NOW + 5, last: NOW + 5 }] });
  await look(NOW + 5 + RED_KEPT_MS + 1, [], ["a"]);
  assert.deepEqual(await mainRedsOf(directory, REPO), {});
  assert.deepEqual(await mainRedsOf(temporaryDirectory("main-reds-"), REPO), {});
});

test("HEY-679: a later real failure is counted without the one main caused", async () => {
  const run = thrownOut(redOnMain);
  await watching(run.pool);
  run.host.seedDefaultBranch(REPO, [], GREEN);
  await watching(run.pool);
  present(run.host.pullAt(URL), "the pull request").queue = removedFrom(removal(0), removal(1));
  startedAt(run.host, removal(1).at - MINUTE);
  run.clock.at = removal(1).at + MINUTE;
  await watching(run.pool);
  assert.equal(asked(run.host, "rerunFailedChecks").length, 1);
});

test("HEY-679: two sightings of a red far apart are two stretches, so nothing between them is taken to be red", async () => {
  const directory = temporaryDirectory("main-reds-");
  const look = (now: number) => noteMainReds(directory, REPO, { failing: new Set(["a"]), passing: new Set(), now });
  await look(NOW);
  await look(NOW + RED_GAP_MS);
  await look(NOW + 2 * RED_GAP_MS + 1);
  assert.deepEqual(await mainRedsOf(directory, REPO), { a: [{ first: NOW, last: NOW + RED_GAP_MS }, { first: NOW + 2 * RED_GAP_MS + 1, last: NOW + 2 * RED_GAP_MS + 1 }] });
});

test("HEY-679: a second removal held back by an unread main, then judged the change's own, is answered as it would have been", async () => {
  const run = thrownOut(redOnMain);
  await watching(run.pool);
  run.host.seedDefaultBranch(REPO, [], GREEN);
  await watching(run.pool);
  present(run.host.pullAt(URL), "the pull request").queue = removedFrom(removal(0), removal(1));
  startedAt(run.host, removal(1).at - MINUTE);
  run.host.seedDefaultBranch(REPO, [], { passing: [], pending: ["middleware"] });
  run.clock.at = removal(1).at + MINUTE;
  await watching(run.pool);
  run.host.seedDefaultBranch(REPO, [], GREEN);
  await watching(run.pool);
  assert.equal(asked(run.host, "rerunFailedChecks").length, 1, note(run));
});

test("HEY-679: a red first seen after the removal is not one the merge group had", () => {
  const main = { failing: new Set<string>(), passing: new Set(["middleware"]), pending: new Set<string>(), branch: "main" };
  const reds = { middleware: [{ first: 21, last: 30 }] };
  assert.deepEqual(mainVerdict(["middleware"], { main, reds, queued: { from: 10, to: 20 } }), { kind: "own" });
});

test("HEY-679: nothing is said of a failure that is the change's own, though its failed jobs are kept", () => {
  const failed = { names: ["middleware"], runId: 1, runUrl: "u" };
  assert.equal(causeWords({ head: "h", at: 1, real: true, failed, own: true }), null);
});

test("HEY-679: two looks at once both record their red, and a red last seen exactly 14 days ago is kept", async () => {
  const directory = temporaryDirectory("main-reds-");
  const look = (names: readonly string[], now: number) => noteMainReds(directory, REPO, { failing: new Set(names), passing: null, now });
  await Promise.all([look(["a"], NOW), look(["b"], NOW)]);
  await look(["c"], NOW + RED_KEPT_MS);
  assert.deepEqual(Object.keys(await mainRedsOf(directory, REPO)).toSorted((first, second) => first.localeCompare(second)), ["a", "b", "c"]);
});

test("HEY-679: every removal main caused is kept, so none of them counts toward the head's limits", async () => {
  const run = thrownOut(redOnMain);
  await watching(run.pool);
  present(run.host.pullAt(URL), "the pull request").queue = removedFrom(removal(0), removal(1));
  run.clock.at = removal(1).at + MINUTE;
  await watching(run.pool);
  const returns = await loadQueueReturns(run.fixture.settings.stateDir);
  assert.deepEqual(returns[URL].excused, [removal(0).at, removal(1).at]);
});

test("HEY-679: a run that says no start time counts a red seen at its removal", async () => {
  const run = thrownOut((host) => host.seedDefaultBranch(REPO, [], GREEN));
  Object.assign(run.host, { readCiRun: async () => ({}) as CiRun });
  await seenRed(run, removal(0).at);
  await watching(run.pool);
  assert.equal(asks(run), 1);
});
