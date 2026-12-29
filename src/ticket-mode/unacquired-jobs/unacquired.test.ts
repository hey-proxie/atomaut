import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { CiJob, CiRun } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { loadSignals } from "../board-signals/store.ts";
import { ciRun, ENDED, gateJob, HEAD, macJob, MINUTE, ranTests, redFeedback, RUN_ID } from "./fixture.ts";
import { lookAtRun } from "./look.ts";
import { withoutUnacquired } from "./pull.ts";
import { loadUnacquired, UNACQUIRED_FILE } from "./store.ts";
import type { UnacquiredRecord } from "./store.types.ts";
import type { CountedJob, JobsEndedAt } from "./unacquired.types.ts";
import { waitSentences } from "./words.ts";

const REPOSITORY = "a11ign/announcement-emulator";
const PULL = `https://github.com/${REPOSITORY}/pull/7`;
const KEY = `${REPOSITORY}#${RUN_ID}`;

/** The run at `attempt`, its Mac job ended at `end`. */
const attemptEnded = (attempt: number, end: number): CiRun =>
  ciRun([macJob(REPOSITORY, { completedAt: new Date(end).toISOString() }), gateJob(REPOSITORY, { createdAt: new Date(end).toISOString() })], { attempt });

/** `board` after `tries` reruns of a run of `jobs`, eight unless said, each attempt read once it is due; answers when the next one ended. */
async function spend(board: ReturnType<typeof boardOver>, jobs: JobsEndedAt, { tries = 8 } = {}): Promise<number> {
  let end = ENDED;
  const tryAt = async (attempt: number): Promise<void> => {
    board.seed(ciRun(jobs(end), { attempt }));
    end = await board.lookAfterWait(end);
  };
  for (let attempt = 1; attempt <= tries; attempt++) await tryAt(attempt);
  return end;
}

/** A board over the fake code host, on a clock a test moves, holding one `run`, whose Mac job was not taken. */
function boardOver(run: CiRun = ciRun([macJob(REPOSITORY), gateJob(REPOSITORY)])) {
  const host = createFakeCodeHost();
  const directory = temporaryDirectory("unacquired-");
  const clock = { ms: ENDED };
  const seed = (next: CiRun): void => { host.ciRuns.runs.set(KEY, next); };
  seed(run);
  const context = () => ({ codeHost: { ...host } as CodeHost, settings: { stateDir: directory }, now: () => clock.ms });
  const look = () => lookAtRun(context(), { repository: REPOSITORY, runId: RUN_ID, pull: PULL });
  const reruns = () => host.checksAndClaims.reruns.length;
  const record = () => loadUnacquired(directory)[KEY];
  const said = () => waitSentences(Object.values(loadUnacquired(directory)));
  const lookAfterWait = async (end: number): Promise<number> => {
    clock.ms = end + 60 * MINUTE;
    await look();
    return clock.ms + MINUTE;
  };
  return { host, dir: directory, clock, seed, look, lookAfterWait, reruns, record, said, context };
}

test("HEY-394: a job no runner took is run again after 5, 15, 30 and then 60 minutes, eight times and no more", async () => {
  const board = boardOver();
  const waits = [5, 15, 30, 60, 60, 60, 60, 60];
  let end = ENDED;
  const tryAfter = async (minutes: number, index: number): Promise<void> => {
    board.seed(attemptEnded(index + 1, end));
    board.clock.ms = end + minutes * MINUTE - 1;
    assert.deepEqual(await board.look(), { hidden: ["demo (macos)", "gate"], isHeld: true });
    assert.equal(board.reruns(), index, `no rerun before ${minutes} minutes`);
    board.clock.ms += 1;
    await board.look();
    assert.equal(board.reruns(), index + 1);
    end = board.clock.ms + MINUTE;
  };
  for (const [index, minutes] of waits.entries()) await tryAfter(minutes, index);
  board.seed(attemptEnded(9, end));
  board.clock.ms = end + 24 * 60 * MINUTE;
  const looked = await board.look();
  assert.equal(looked.isHeld, true);
  await board.look();
  assert.equal(board.reruns(), 8, "there is no ninth");
  const clockOfEnd = new Date(end).toISOString().slice(11, 16);
  assert.equal(board.said(), `GitHub gave no Mac for demo (macos) in 8 tries, the last at ${clockOfEnd}Z`);
  assert.deepEqual(loadSignals(board.dir).map(({ kind, act }) => [kind, act]), [["needs-you", `rerun_checks(pull: "${PULL}")`]]);
});

test("HEY-394: the sentence says the next try and its time, and then that it was asked", async () => {
  const board = boardOver();
  await board.look();
  assert.equal(board.said(), "waits for a Mac from GitHub, try 1 of 8, next at 04:05Z");
  board.clock.ms = ENDED + 6 * MINUTE;
  await board.look();
  await board.look();
  assert.equal(board.reruns(), 1, "nothing more is asked while the host still shows the attempt asked at");
  assert.equal(board.said(), "waits for a Mac from GitHub, try 1 of 8, asked at 04:06Z");
});

test("HEY-394: a job that did not ask for a Mac waits for a machine", async () => {
  const board = boardOver(ciRun([macJob(REPOSITORY, { labels: ["ubuntu-latest"] })]));
  await board.look();
  assert.equal(board.said(), "waits for a machine from GitHub, try 1 of 8, next at 04:05Z");
});

test("HEY-394: nothing is rerun while the run, or a sibling run of its workflow, is going, or the host cannot say", async () => {
  const board = boardOver(ciRun([macJob(REPOSITORY)], { status: "in_progress", conclusion: null }));
  board.clock.ms = ENDED + 60 * MINUTE;
  await board.look();
  assert.equal(board.reruns(), 0);
  board.seed(ciRun([macJob(REPOSITORY)]));
  for (const going of [true, null]) {
    board.host.checksAndClaims.runsInProgress = going;
    await board.look();
  }
  assert.equal(board.reruns(), 0);
  assert.equal(board.record()?.tries, 0);
  board.host.checksAndClaims.runsInProgress = false;
  await board.look();
  assert.equal(board.reruns(), 1);
});

test("HEY-394: a real failure and a job cancelled by hand are never run again, and a real failure beside an unacquired job is still told", async () => {
  const real = boardOver(ciRun([macJob(REPOSITORY), gateJob(REPOSITORY), ranTests(REPOSITORY)]));
  real.clock.ms = ENDED + 60 * MINUTE;
  assert.deepEqual(await real.look(), { hidden: ["demo (macos)"], isHeld: false });
  const byHand = boardOver(ciRun([macJob(REPOSITORY, { notAcquired: false })], { conclusion: "cancelled" }));
  byHand.clock.ms = ENDED + 60 * MINUTE;
  assert.deepEqual(await byHand.look(), { hidden: [], isHeld: false });
  assert.deepEqual([real.reruns(), byHand.reruns(), real.said(), byHand.said()], [0, 0, null, null]);
});

test("HEY-394: when the host cannot say, the red is held back for 15 minutes and no longer, with no rerun", async () => {
  const board = boardOver(ciRun([macJob(REPOSITORY, { notAcquired: undefined }), gateJob(REPOSITORY)]));
  board.clock.ms = ENDED + 15 * MINUTE - 1;
  assert.deepEqual(await board.look(), { hidden: ["demo (macos)", "gate"], isHeld: true });
  board.clock.ms += 1;
  assert.deepEqual(await board.look(), { hidden: [], isHeld: false });
  assert.equal(board.reruns(), 0);
});

test("HEY-394: a host that does not say the run's commit is read as it was before", async () => {
  const board = boardOver(ciRun([macJob(REPOSITORY, { notAcquired: undefined }), gateJob(REPOSITORY)], { headSha: undefined }));
  assert.deepEqual(await board.look(), { hidden: [], isHeld: false });
});

test("HEY-394: a restart does not start the count again", async () => {
  const board = boardOver();
  board.clock.ms = ENDED + 5 * MINUTE;
  await board.look();
  board.seed(attemptEnded(2, ENDED + 10 * MINUTE));
  board.clock.ms = ENDED + 25 * MINUTE;
  await board.look();
  assert.deepEqual([board.reruns(), board.record()?.tries], [2, 2]);
});

test("HEY-394: a board that stopped between writing a try and asking the host loses that try and asks no extra one", async () => {
  const board = boardOver();
  board.clock.ms = ENDED + 5 * MINUTE;
  await board.look();
  const path = join(board.dir, UNACQUIRED_FILE);
  const stored = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ [KEY]: { ...stored[KEY], answered: false } }));
  board.host.checksAndClaims.reruns.length = 0;
  board.clock.ms = ENDED + 20 * MINUTE - 1;
  await board.look();
  assert.equal(board.reruns(), 0, "the lost try's own wait runs from the ask");
  board.clock.ms += 1;
  await board.look();
  assert.deepEqual([board.reruns(), board.record()?.tries], [1, 2]);
});

test("HEY-394: a refused rerun uses its try, its wait runs from the refusal, and the last refusal is in the final words", async () => {
  const board = boardOver();
  board.host.refuseReruns("Resource not accessible by integration");
  let at = ENDED + 5 * MINUTE;
  const refusedThen = async (minutes: number): Promise<void> => {
    board.clock.ms = at;
    await board.look();
    at += minutes * MINUTE;
  };
  for (const next of [15, 30, 60, 60, 60, 60, 60, 60]) await refusedThen(next);
  assert.equal(board.record()?.tries, 8);
  assert.match(board.said() ?? "", /in 8 tries, .*; the last rerun was refused: Resource not accessible by integration$/);
});

test("HEY-394: a store that cannot be read reruns nothing and hides nothing", async () => {
  const board = boardOver();
  writeFileSync(join(board.dir, UNACQUIRED_FILE), "not json");
  board.clock.ms = ENDED + 60 * MINUTE;
  assert.deepEqual(await board.look(), { hidden: [], isHeld: false });
  assert.equal(board.reruns(), 0);
});

test("HEY-394: a pull request's read loses the unacquired job and its gate, and is pending, not green", async () => {
  const board = boardOver();
  const { url } = board.host.seedPull(REPOSITORY, 7, { head: HEAD, feedback: redFeedback(REPOSITORY) });
  const read = present(await board.host.readPullFeedback(url, ""), "the pull request feedback at the url");
  const masked = await withoutUnacquired(board.context(), url, read);
  assert.deepEqual([masked.failing, masked.failures, masked.cancelled, masked.pendingRequired], [[], [], [], ["demo (macos)", "gate"]]);
  await withoutUnacquired(board.context(), url, { ...read, state: "merged" });
  assert.deepEqual(loadUnacquired(board.dir), {}, "a merged pull request's runs are forgotten");
});

test("HEY-394: a red that is not the run's is left as it is, and the run is not read a second time", async () => {
  const board = boardOver(ciRun([ranTests(REPOSITORY)]));
  const failures = [{ name: "tests", detailsUrl: present(ranTests(REPOSITORY).detailsUrl, "the details link of the tests check run") }];
  const { url } = board.host.seedPull(REPOSITORY, 7, { head: HEAD, feedback: { failing: ["tests"], failures } });
  const read = present(await board.host.readPullFeedback(url, ""), "the pull request feedback at the url");
  const context = board.context();
  assert.deepEqual(await withoutUnacquired(context, url, read), read);
  await withoutUnacquired(context, url, read);
  assert.equal(board.host.ciRuns.asked.length, 1);
});

test("HEY-394: one read that cannot say long after the job ended keeps the count, tells nothing, and a lasting one tells the red", async () => {
  const board = boardOver();
  board.clock.ms = ENDED + 20 * MINUTE;
  await board.look();
  board.seed(ciRun([macJob(REPOSITORY, { notAcquired: undefined }), gateJob(REPOSITORY)], { attempt: 2 }));
  assert.deepEqual(await board.look(), { hidden: ["demo (macos)", "gate"], isHeld: true });
  board.clock.ms += 60 * MINUTE;
  assert.deepEqual(await board.look(), { hidden: [], isHeld: false });
  assert.equal(board.record()?.tries, 1);
});

test("HEY-394: a real failure of a run still going is told, and the unacquired job beside it is not", async () => {
  const board = boardOver(ciRun([macJob(REPOSITORY), ranTests(REPOSITORY)], { status: "in_progress", conclusion: null }));
  board.seed(ciRun([macJob(REPOSITORY), { ...ranTests(REPOSITORY), createdAt: new Date(ENDED - MINUTE).toISOString() }], { status: "in_progress", conclusion: null }));
  const looked = await board.look();
  assert.deepEqual(looked.hidden, ["demo (macos)"]);
});

test("HEY-394: two looks at once make one rerun", async () => {
  const board = boardOver();
  board.clock.ms = ENDED + 5 * MINUTE;
  await Promise.all([board.look(), board.look()]);
  assert.deepEqual([board.reruns(), board.record()?.tries], [1, 1]);
});

test("HEY-394: a held required check is pending beside another red, so it never reads as passed", async () => {
  const board = boardOver();
  const feedback = redFeedback(REPOSITORY);
  const lint = { name: "lint", detailsUrl: null };
  const { url } = board.host.seedPull(REPOSITORY, 7, { head: HEAD, feedback: { ...feedback, failing: ["gate", "lint"], failures: [...present(feedback.failures, "the list of failed checks in the feedback"), lint], pendingRequired: [] } });
  const masked = await withoutUnacquired(board.context(), url, present(await board.host.readPullFeedback(url, ""), "the pull request feedback at the url"));
  assert.deepEqual([masked.failing, masked.pendingRequired], [["lint"], ["gate"]]);
});

/** The job `name` of the chain of run 52295182049, ended at `end`, with `over` laid on it. */
const chainJob = (name: string, end: number, over: Partial<CiJob> = {}): CiJob => macJob(REPOSITORY, { name, completedAt: new Date(end).toISOString(), createdAt: new Date(end).toISOString(), ...over });
const BUNDLE = "bundles / bundle (darwin-arm64)";
const INSTALL = "install (darwin-arm64, macos-latest)";

test("HEY-556: a second job's first miss is tried 8 times of its own, after a job that used 8 got its machine", async () => {
  const skipped = (end: number): CiJob => chainJob(INSTALL, end, { conclusion: "skipped", notAcquired: false });
  const board = boardOver();
  const end = await spend(board, (at) => [chainJob(BUNDLE, at), skipped(at)]);
  assert.equal(board.record()?.tries, 8);
  board.seed(ciRun([chainJob(BUNDLE, end, { conclusion: "success", notAcquired: false }), chainJob(INSTALL, end)], { attempt: 9 }));
  board.clock.ms = end;
  await board.look();
  assert.deepEqual(board.record()?.view, { state: "waiting", try: 1, at: end + 5 * MINUTE });
  assert.deepEqual([board.record()?.jobTries, loadSignals(board.dir)], [{}, []]);
  board.clock.ms = end + 5 * MINUTE;
  await board.look();
  assert.deepEqual([board.reruns(), board.record()?.tries, board.record()?.jobTries], [9, 1, { [INSTALL]: 1 }]);
});

test("HEY-556: each job has its own count: the run is out of tries when one reaches 8, and the sentence names that one alone", async () => {
  const board = boardOver();
  const early = await spend(board, (at) => [chainJob(BUNDLE, at)], { tries: 6 });
  board.seed(ciRun([chainJob(BUNDLE, early), chainJob(INSTALL, early)], { attempt: 7 }));
  board.clock.ms = early + 60 * MINUTE;
  await board.look();
  assert.deepEqual(board.record()?.jobTries, { [BUNDLE]: 7, [INSTALL]: 1 });
  board.seed(ciRun([chainJob(BUNDLE, early), chainJob(INSTALL, early)], { attempt: 8 }));
  board.clock.ms += 61 * MINUTE;
  await board.look();
  board.seed(ciRun([chainJob(BUNDLE, early), chainJob(INSTALL, early)], { attempt: 9 }));
  board.clock.ms += 61 * MINUTE;
  await board.look();
  assert.deepEqual([board.reruns(), board.record()?.view?.state], [8, "spent"]);
  assert.match(board.said() ?? "", /^GitHub gave no Mac for bundles \/ bundle \(darwin-arm64\) in 8 tries/);
});

const COUNTED: readonly CountedJob[] = [
  { name: "is running", over: { status: "in_progress", conclusion: null }, kept: false },
  { name: "passed", over: { conclusion: "success", notAcquired: undefined }, kept: false },
  { name: "timed out", over: { conclusion: "timed_out", notAcquired: undefined }, kept: false },
  { name: "failed on a machine", over: { conclusion: "failure", notAcquired: false }, kept: false },
  { name: "is queued", over: { status: "queued", conclusion: null }, kept: true },
  { name: "was skipped", over: { conclusion: "skipped", notAcquired: false }, kept: true },
  { name: "was cancelled by hand", over: { conclusion: "cancelled", notAcquired: false }, kept: true },
  { name: "failed with nothing said of its machine", over: { conclusion: "failure", notAcquired: undefined }, kept: true },
];

for (const { name, over, kept } of COUNTED) {
  test(`HEY-556: the count of a job that ${name} is ${kept ? "kept" : "started again"}`, async () => {
    const board = boardOver();
    const end = await spend(board, (at) => [chainJob(BUNDLE, at)], { tries: 2 });
    board.seed(ciRun([chainJob(BUNDLE, end, over), chainJob(INSTALL, end)], { attempt: 3 }));
    board.clock.ms = end;
    await board.look();
    assert.deepEqual(board.record()?.jobTries, kept ? { [BUNDLE]: 2 } : {});
  });
}

test("HEY-556: a record the release before wrote keeps its count for the jobs it names", async () => {
  const board = boardOver();
  const end = await spend(board, (at) => [chainJob(BUNDLE, at)], { tries: 3 });
  const path = join(board.dir, UNACQUIRED_FILE);
  const old = withoutKeys(JSON.parse(readFileSync(path, "utf8"))[KEY] as UnacquiredRecord, "jobTries");
  writeFileSync(path, JSON.stringify({ [KEY]: old }));
  board.seed(ciRun([chainJob(BUNDLE, end), chainJob(INSTALL, end)], { attempt: 4 }));
  board.clock.ms = end + 60 * MINUTE;
  await board.look();
  assert.deepEqual(board.record()?.jobTries, { [BUNDLE]: 4, [INSTALL]: 1 });
});

test("HEY-556: a sentence whose counts by job are older than the run's tries, as after a roll back, still names the jobs", async () => {
  const board = boardOver();
  const end = await spend(board, (at) => [chainJob(BUNDLE, at)], { tries: 2 });
  board.seed(ciRun([chainJob(BUNDLE, end)], { attempt: 3 }));
  board.clock.ms = end;
  await board.look();
  const kept = present(board.record(), "the record kept of the run");
  assert.match(waitSentences([{ ...kept, tries: 8, view: { state: "spent", try: 8, at: end } }]) ?? "", /for bundles \/ bundle \(darwin-arm64\) in 8 tries/);
});

test("HEY-556: a rerun under way says its try, also while it shows no unacquired job", async () => {
  const board = boardOver();
  board.clock.ms = ENDED + 5 * MINUTE;
  await board.look();
  board.seed(ciRun([macJob(REPOSITORY, { status: "in_progress", conclusion: null, notAcquired: undefined })], { attempt: 2, status: "in_progress", conclusion: null }));
  await board.look();
  assert.deepEqual(board.record()?.view, { state: "running", try: 1, at: ENDED + 5 * MINUTE });
  assert.equal(board.record()?.tries, 1);
});

test("HEY-556: a job first missed while its run is still going waits for try 1", async () => {
  const board = boardOver(ciRun([macJob(REPOSITORY)], { status: "in_progress", conclusion: null }));
  await board.look();
  await board.look();
  assert.deepEqual(board.record()?.view, { state: "waiting", try: 1, at: ENDED + 5 * MINUTE });
});
