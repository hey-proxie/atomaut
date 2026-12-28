import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost, fakePullUrl } from "../../plugins/fakes/code-host.ts";
import { checkNote } from "../board-view/run-reason.ts";
import type { CheckHead, ViewEntry } from "../board-view/view-types-and-filters.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { MAX_REFUSALS } from "../pr-state-machine/cancelled-run-transitions.ts";
import { flakesPath, readFlakes } from "../pull-reading/flakes.ts";
import { finishedWith } from "../pull-reading/kept-pulls-fixture.ts";
import { type Entry, replace } from "../queue/queue-entries-and-outcomes.ts";
import type { OverrunSetup } from "./overrun-pool.types.ts";


const MINUTE = 60_000;
const START = Date.parse("2026-12-22T15:17:47Z");
const REPOSITORY = "hey-proxie/atomaut";
const duplicate = (job: number): string => `https://github.com/${REPOSITORY}/actions/runs/51093527999/job/${job}`;
const URL = fakePullUrl(REPOSITORY, 2572);
const KEY = "HEY-272";
const HEAD = "8e702f39".padEnd(40, "0");
const AT = "8e702f39";
/** The job of `ui` at the run's attempt number `attempt`. */
const jobAt = (attempt: number): string => `https://github.com/${REPOSITORY}/actions/runs/51093527407/job/${attempt}`;
/** The job of the `gate` that a cancel leaves behind. */
const GATE = `https://github.com/${REPOSITORY}/actions/runs/51093527407/job/9`;
/** `ui` took 4 minutes in each of its last five runs. */
const PAST = [4, 4, 4, 4, 4].map((minutes) => minutes * MINUTE);

const NOTHING_ON_HEAD: Partial<PullFeedback> = { running: [], failing: [], failures: [], failedAt: null, pendingRequired: [], cancelledRequired: [], cancelled: [] };
const GREEN = NOTHING_ON_HEAD;
/** What the head shows once a cancel ended the run: `ui` and the `gate` behind it are cancelled. */
const CANCELLED: Partial<PullFeedback> = { ...NOTHING_ON_HEAD, pendingRequired: ["gate"], cancelledRequired: [{ name: "gate", detailsUrl: GATE }], cancelled: [{ name: "ui", detailsUrl: jobAt(1) }, { name: "gate", detailsUrl: GATE }] };
/** What the head shows while `ui` runs at `attempt`, since `startedAt`: the cancelled gate of the attempt before stays there on a rerun. */
const runningUi = (attempt: number, startedAt: number): Partial<PullFeedback> => ({ ...(attempt === 1 ? { ...NOTHING_ON_HEAD, pendingRequired: ["ui"] } : { ...CANCELLED, cancelled: [{ name: "gate", detailsUrl: GATE }] }), running: [{ name: "ui", startedAt, detailsUrl: jobAt(attempt) }] });
/** What the head shows once `ui` failed at `attempt`, at `failedAt`, and the gate with it. */
const failedUi = (attempt: number, failedAt: number): Partial<PullFeedback> => ({ ...NOTHING_ON_HEAD, failing: ["gate"], failures: [{ name: "ui", detailsUrl: jobAt(attempt) }, { name: "gate", detailsUrl: GATE }], failedAt });

/** The board over the ticket finished on pull request #2572, on a paused queue so that a round stays queued. `known` is the record its head already has, `standing` what else the host says of the pull request, and `past` how long `ui` took before. `watch` is one watch some minutes later with the head showing what it is given, `round` the round the board queued or null, and `reruns` every attempt it made to run the check again, by either way it reruns. */
function world({ known, standing = {}, past = PAST }: OverrunSetup = {}) {
  const clock = { ms: START };
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPOSITORY, 2572, { head: HEAD, feedback: standing });
  const checks = host.checksAndClaims;
  for (const attempt of [1, 2, 3]) checks.usualDurations.set(jobAt(attempt), past);
  const fixture = poolFixture({ keys: [KEY], now: () => clock.ms, clones: { atomaut: "/repos/atomaut" } });
  const finished = finishedWith(KEY, { kind: "ready-pr", prs: [{ repo: "atomaut", url: URL }] }, { at: START - 10 });
  fixture.store.set({ ...finished, paused: true });
  const change = (over: Partial<Entry>) => fixture.store.set(replace(fixture.store.get(), KEY, (entry) => ({ ...entry, ...over })));
  if (known !== undefined) change({ checkHeads: { [URL]: known } });
  const hostFile = join(fixture.root, "host.json");
  writeFileSync(hostFile, "{}");
  const board = { pool: fixture.restart({ codeHost: host, hostFile }) };
  const entry = () => fixture.entry(KEY);
  return {
    clock, host, checks, entry, change,
    watch: async (minutes: number, shows: Partial<PullFeedback>) => {
      clock.ms += minutes * MINUTE;
      host.pullAt(URL)!.feedback = { ...standing, ...shows };
      await board.pool.watchFeedback();
    },
    hint: () => board.pool.hintedReads().readPulls([URL]),
    restart: () => { board.pool = fixture.restart({ codeHost: host, hostFile }); },
    record: () => entry().checkHeads?.[URL],
    card: () => checkNote(entry() as unknown as ViewEntry),
    flakes: () => { const read = readFlakes(flakesPath(fixture.settings.stateDir)); return "flakes" in read ? read.flakes : read; },
    round: () => (entry().phase === "queued" ? entry().feedback ?? "" : null),
    reruns: () => [...checks.reruns, ...checks.runReruns],
  };
}

type World = ReturnType<typeof world>;

/** The first overrun of `board`: `ui` has run 14 minutes, the board stops it, the run ends, and the board reruns it. */
async function overrunOnce(board: World): Promise<void> {
  await board.watch(14, runningUi(1, START));
  await board.watch(1, CANCELLED);
}

/** The second overrun of `board`, 13 minutes into the attempt that began at the rerun: stopped, and the run ends. */
async function overrunAgain(board: World): Promise<void> {
  const startedAt = board.clock.ms;
  await board.watch(13, runningUi(2, startedAt));
  await board.watch(1, CANCELLED);
}

/** Ends the round of `board` with nothing pushed, `asked` minutes after it began. */
function endRound(board: World): void {
  const startedAt = board.clock.ms;
  const { clock } = board;
  clock.ms += 5 * MINUTE;
  board.change({ phase: "finished", startedAt, finishedAt: clock.ms, outcome: { kind: "ready-pr", prs: [{ repo: "atomaut", url: URL }] } } as Partial<Entry>);
}

test("HEY-278: a check that hangs once is stopped, rerun once when its run has ended, and recorded as a flake when it passes, with no round", async () => {
  const board = world();
  await board.watch(14, runningUi(1, START));
  assert.deepEqual([board.checks.cancels, board.reruns()], [[[jobAt(1)]], []], "stopped first: GitHub reruns no run that is going");
  assert.equal(board.card(), `ui has run 14 min on ${AT}, and its longest healthy run took 4 (its steps could not be read): stopped, and it will be run again once`);
  board.checks.runsInProgress = true;
  await board.watch(1, CANCELLED);
  assert.deepEqual(board.reruns(), [], "not while a run of the workflow is still going at the head");
  board.checks.runsInProgress = false;
  await board.watch(1, CANCELLED);
  assert.deepEqual(board.reruns(), [[jobAt(1)]]);
  assert.equal(board.card(), `Reran ui on ${AT}: it ran 14 min, and its longest healthy run took 4 (its steps could not be read). If it runs too long again, the worker is asked`);
  await board.watch(3, runningUi(2, board.clock.ms));
  await board.watch(2, GREEN);
  await board.watch(1, GREEN);
  assert.deepEqual(board.flakes(), [{ test: "ui ran too long", check: "ui", run: jobAt(1), head: HEAD, pull: URL, at: board.clock.ms - MINUTE }]);
  assert.deepEqual([board.checks.cancels.length, board.reruns().length, board.round()], [1, 1, null]);
});

test("HEY-278: a check that hangs twice is stopped twice and rerun once, and the worker is asked, with how long each attempt ran, its longest healthy run and the end of its log", async () => {
  const board = world();
  board.checks.logs.set(jobAt(2), "2026-12-22T15:55:37.1Z ui:test stopped itself after 10 min\n2026-12-22T15:55:37.2Z ##[error]The operation was canceled.\n2026-12-22T15:55:43.5Z Terminate orphan process: pid (2908) (MainThread)\n");
  await overrunOnce(board);
  await overrunAgain(board);
  const round = board.round() ?? "";
  assert.match(round, /ui ran too long on the head commit of .*2572: on the first attempt ui ran 14 min, and its longest healthy run took 4 \(its steps could not be read\); on the second ui ran 13 min, and its longest healthy run took 4 \(its steps could not be read\)\. /);
  assert.match(round, /Find what does not end, and push a fix\. The board will not run it again at this commit\..*`Blocked-by:`/);
  assert.match(round, /\n {2}ui:test stopped itself after 10 min/);
  assert.doesNotMatch(round, /orphan process|operation was canceled/, "the runner's clean-up is not the job's log");
  endRound(board);
  for (const minutes of [1, 20]) await board.watch(minutes, CANCELLED);
  assert.deepEqual([board.checks.cancels, board.reruns(), board.round()], [[[jobAt(1)], [jobAt(2)]], [[jobAt(1)]], null]);
});

test("HEY-278: an approved, armed pull request whose gate the board cancelled gets no rerun of that gate, before the one rerun or after the second overrun", async () => {
  const board = world({ standing: { verdictAtHead: "approved", reviewDecision: "approved", armed: true, blocked: true } });
  await overrunOnce(board);
  assert.deepEqual(board.checks.runReruns, []);
  await overrunAgain(board);
  endRound(board);
  await board.watch(1, CANCELLED);
  assert.deepEqual([board.checks.runReruns, board.checks.reruns.length], [[], 1]);
});

test("HEY-278: a reply that calls the failure unrelated gets no rerun at a head on which a check ran too long", async () => {
  const board = world();
  await overrunOnce(board);
  await board.watch(6, failedUi(2, board.clock.ms + 5 * MINUTE));
  assert.match(board.round() ?? "", /ui failed on the head commit/, "the rerun failed by itself: the worker is asked");
  assert.doesNotMatch(board.round() ?? "", /the board then reruns the failed jobs/, "and is not offered a rerun the board will not make");
  const failedAt = board.clock.ms;
  endRound(board);
  board.host.pullAt(URL)!.replies = [{ author: "worker-bot", at: board.clock.ms - MINUTE, url: `${URL}#issuecomment-1`, text: "This failure is unrelated to my change." }];
  await board.watch(1, failedUi(2, failedAt));
  assert.equal(board.reruns().length, 1);
});

test("HEY-278: a job GitHub's limit cut, rerun as a red check, that then runs too long goes to the worker with no second rerun", async () => {
  const board = world();
  await board.watch(1, failedUi(1, START));
  assert.equal(board.reruns().length, 1, "the ordinary rerun of a red check");
  await overrunAgain(board);
  assert.match(board.round() ?? "", /the board had already rerun the jobs of this commit once, and then ui ran 13 min, and its longest healthy run took 4/);
  assert.equal(board.reruns().length, 1);
});

test("HEY-278: a job the board stopped and reran, which then fails, goes to the worker, for an infrastructure reason to a person, and is not rerun", async () => {
  const cut = world();
  await overrunOnce(cut);
  await cut.watch(15, failedUi(2, cut.clock.ms + 15 * MINUTE));
  assert.deepEqual([cut.reruns().length, cut.round() === null], [1, false]);
  const lost = world();
  lost.checks.logs.set(jobAt(2), "##[error]The runner has received a shutdown signal.");
  await overrunOnce(lost);
  await lost.watch(5, failedUi(2, lost.clock.ms + 5 * MINUTE));
  assert.deepEqual([lost.reruns().length, lost.round()], [1, null]);
  assert.match(lost.card() ?? "", /ui failed on 8e702f39 for an infrastructure reason after the one rerun the commit gets: a person decides/);
});

test("HEY-278: a check that is not late, not over one and a half times its longest run, queued, with four past durations, or on a host that cannot say it or stop it is left alone", async () => {
  const leftAlone = async (board: World, minutes: number, shows: Partial<PullFeedback>) => {
    await board.watch(minutes, shows);
    assert.deepEqual([board.checks.cancels, board.reruns(), board.record(), board.card()], [[], [], undefined, null]);
  };
  const early = world({ past: [1, 1, 1, 1, 1].map((minutes) => minutes * MINUTE) });
  await leftAlone(early, 10, runningUi(1, START));
  assert.deepEqual(early.host.calls.filter((call) => call.startsWith("readUsualDurations")), [], "and past durations are not read for it");
  await leftAlone(world({ past: [10, 4, 4, 4, 4].map((minutes) => minutes * MINUTE) }), 15, runningUi(1, START));
  await leftAlone(world(), 60, { ...NOTHING_ON_HEAD, pendingRequired: ["ui"] });
  await leftAlone(world({ past: PAST.slice(1) }), 60, runningUi(1, START));
  const unasked = world();
  unasked.checks.usualDurations.clear();
  await leftAlone(unasked, 60, runningUi(1, START));
  const without = (operation: string): World => {
    const older = world();
    Reflect.deleteProperty(older.host, operation);
    return older;
  };
  for (const operation of ["cancelRuns", "readUsualDurations"]) await leftAlone(without(operation), 60, runningUi(1, START));
  await leftAlone(world(), 60, { ...runningUi(1, START), running: undefined });
});

test("HEY-278: the past durations are asked once a day for a check, and again at the next watch when the host could not say", async () => {
  const board = world({ past: PAST.map((ms) => ms * 2) });
  const asked = () => board.host.calls.filter((call) => call.startsWith("readUsualDurations")).length;
  await board.watch(11, runningUi(1, START));
  await board.watch(1, runningUi(1, START));
  assert.equal(asked(), 1);
  const unread = world();
  unread.checks.usualDurations.clear();
  await unread.watch(14, runningUi(1, START));
  unread.checks.usualDurations.set(jobAt(1), PAST);
  await unread.watch(1, runningUi(1, START));
  assert.equal(unread.checks.cancels.length, 1);
});

test("HEY-278: a board restarted between the cancel and the rerun makes one rerun", async () => {
  const board = world();
  await board.watch(14, runningUi(1, START));
  board.restart();
  await board.watch(1, CANCELLED);
  board.restart();
  await board.watch(1, runningUi(2, board.clock.ms));
  await board.watch(1, CANCELLED);
  assert.deepEqual([board.checks.cancels.length, board.reruns()], [1, [[jobAt(1)]]]);
});

test("HEY-278: a board that stopped after the cancel, before it recorded the host's answer, still reruns the check", async () => {
  const board = world();
  const cancelRuns = board.host.cancelRuns!.bind(board.host);
  let written: CheckHead | undefined;
  board.host.cancelRuns = async (urls) => { written = board.record(); return cancelRuns(urls); };
  await board.watch(14, runningUi(1, START));
  board.change({ checkHeads: { [URL]: written! } });
  board.restart();
  await board.watch(1, CANCELLED);
  assert.deepEqual(board.reruns(), [[jobAt(1)]]);
});

test(`HEY-278: ${MAX_REFUSALS} refused cancels end in the card's note, with GitHub's reason, and the check's own result is still answered`, async () => {
  const board = world();
  board.checks.cancelRefusal = "Resource not accessible by integration";
  await board.watch(14, runningUi(1, START));
  assert.equal(board.card(), `ui has run 14 min on ${AT}, and its longest healthy run took 4 (its steps could not be read), and could not be stopped yet (Resource not accessible by integration): asked again next watch`);
  for (const minutes of [1, 1, 1, 1]) await board.watch(minutes, runningUi(1, START));
  assert.equal(board.host.calls.filter((call) => call === "cancelRuns").length, MAX_REFUSALS);
  assert.equal(board.card(), `ui has run 14 min on ${AT}, and its longest healthy run took 4 (its steps could not be read), and could not be stopped (Resource not accessible by integration): a person decides`);
  await board.watch(1, GREEN);
  assert.deepEqual([board.card(), board.reruns(), board.flakes()], [null, [], []], "it passed by itself: nothing is said of it and it is no flake");
});

test("HEY-287: hinted watches do not spend the refusals a cancel has", async () => {
  const board = world();
  board.checks.cancelRefusal = "Resource not accessible by integration";
  await board.watch(14, runningUi(1, START));
  for (let hint = 0; hint < MAX_REFUSALS; hint += 1) await board.hint();
  assert.equal(board.host.calls.filter((call) => call === "cancelRuns").length, 1);
});

test("HEY-278: a run still going 15 minutes after the host took the cancel is named for a person, and is rerun once it does end", async () => {
  const board = world();
  await board.watch(14, runningUi(1, START));
  await board.watch(14, runningUi(1, START));
  assert.match(board.card() ?? "", /stopped, and it will be run again once$/);
  await board.watch(1, runningUi(1, START));
  assert.equal(board.card(), `ui has run 14 min on ${AT}, and its longest healthy run took 4 (its steps could not be read), and could not be stopped (it still runs 15 min after the code host took the cancel): a person decides`);
  assert.equal(board.checks.cancels.length, 1);
  await board.watch(1, CANCELLED);
  assert.equal(board.reruns().length, 1);
});

test("HEY-278: a rerun the host refuses goes to the worker with the reason", async () => {
  const board = world();
  await board.watch(14, runningUi(1, START));
  board.checks.rerunRefusal = "This workflow run cannot be retried";
  await board.watch(1, CANCELLED);
  assert.match(board.round() ?? "", /ui ran 14 min, and its longest healthy run took 4 \(its steps could not be read\), on the head commit of .*could not rerun it \(This workflow run cannot be retried\)/);
});

test("HEY-278: a check that failed by itself before the cancel landed is rerun as any red check is, and the head then gets no other rerun", async () => {
  const board = world();
  await board.watch(14, runningUi(1, START));
  await board.watch(1, failedUi(1, board.clock.ms));
  assert.match(board.card() ?? "", /^Reran ui on 8e702f39 before asking a worker/);
  await overrunAgain(board);
  assert.deepEqual([board.reruns().length, board.round() === null], [1, false]);
});

test("HEY-278: the failure of the attempt before, still shown while the rerun's jobs are going, starts no round however long that takes", async () => {
  const board = world();
  await board.watch(14, runningUi(1, START));
  const old = failedUi(1, board.clock.ms);
  await board.watch(1, { ...old, failures: [{ name: "gate", detailsUrl: GATE }] });
  assert.equal(board.reruns().length, 1);
  board.checks.runsInProgress = true;
  await board.watch(8, { ...old, failures: [{ name: "gate", detailsUrl: GATE }] });
  assert.equal(board.round(), null);
});

test("HEY-278: a new head starts afresh: its check is stopped and rerun once", async () => {
  const board = world();
  await overrunOnce(board);
  board.host.pullAt(URL)!.head = "b".repeat(40);
  const startedAt = board.clock.ms;
  await board.watch(13, runningUi(3, startedAt));
  await board.watch(1, CANCELLED);
  assert.deepEqual([board.reruns(), board.round()], [[[jobAt(1)], [jobAt(3)]], null]);
});

test("HEY-278: a check that is not required, stopped while the required ones are green, is rerun and not read as passed, and a cancelled rerun goes to the worker", async () => {
  const cancelled = { ...GREEN, cancelled: [{ name: "ui", detailsUrl: jobAt(1) }] };
  const board = world();
  await board.watch(14, { ...runningUi(1, START), pendingRequired: [] });
  await board.watch(3, cancelled);
  assert.equal(board.reruns().length, 1);
  board.checks.runsInProgress = true;
  await board.watch(3, cancelled);
  assert.deepEqual([board.flakes(), board.round()], [[], null], "the rerun has not reached the head yet: that is no pass");
  board.checks.runsInProgress = false;
  await board.watch(3, cancelled);
  assert.match(board.round() ?? "", /ran it again, and that run was cancelled before it ended/);
  assert.deepEqual([board.flakes(), board.reruns().length], [[], 1]);
});

test("HEY-278: once the overlong check passed on its rerun, a cancelled duplicate of the gate is rerun as before", async () => {
  const board = world({ standing: { verdictAtHead: "approved", reviewDecision: "approved", armed: true, blocked: true } });
  await overrunOnce(board);
  await board.watch(4, GREEN);
  await board.watch(3, { ...CANCELLED, cancelled: [{ name: "gate", detailsUrl: GATE }] });
  assert.deepEqual(board.checks.runReruns, [[GATE]]);
});

test("HEY-278: a job of the same name in another workflow is judged by its own past durations", async () => {
  const board = world({ past: PAST.map((ms) => ms * 2) });
  await board.watch(11, runningUi(1, START));
  const other = `https://github.com/${REPOSITORY}/actions/runs/77/job/1`;
  board.checks.usualDurations.set(other, PAST.map((ms) => ms * 8));
  await board.watch(9, { ...NOTHING_ON_HEAD, running: [{ name: "ui", startedAt: START, detailsUrl: other }] });
  assert.deepEqual([board.checks.cancels, board.record()], [[], undefined]);
});

test("HEY-278: of two overlong checks, one that ended is not asked for again, and only the one that was cancelled is rerun", async () => {
  const board = world();
  const slow = { name: "bench", startedAt: START, detailsUrl: `https://github.com/${REPOSITORY}/actions/runs/88/job/1` };
  board.checks.usualDurations.set(slow.detailsUrl, PAST);
  const ui = runningUi(1, START);
  board.checks.cancelRefusal = "HTTP 502";
  await board.watch(14, { ...ui, running: [...ui.running!, slow] });
  board.checks.cancelRefusal = null;
  await board.watch(3, { ...NOTHING_ON_HEAD, running: [slow] });
  assert.deepEqual(board.checks.cancels, [[slow.detailsUrl]]);
  await board.watch(3, { ...NOTHING_ON_HEAD, cancelled: [slow] });
  assert.deepEqual(board.reruns(), [[slow.detailsUrl]]);
});

test("HEY-278: a hold on a check red on main outlives an overrun: the branch is updated from main once main passes, and no worker is asked", async () => {
  const LINT = { name: "lint", detailsUrl: `https://github.com/${REPOSITORY}/actions/runs/51093527407/job/5` };
  const lintRed = { failing: ["lint"], failures: [LINT] };
  const board = world({ known: { head: HEAD, step: "not-ours", note: "lint is red on main", notOurs: { lint: null }, waitingOnMain: ["lint"] }, standing: { base: "main" } });
  board.host.seedDefaultBranch(REPOSITORY, ["lint"], { passing: [], pending: [] });
  await board.watch(14, { ...runningUi(1, START), ...lintRed });
  await board.watch(3, { ...CANCELLED, ...lintRed });
  assert.equal(board.reruns().length, 1);
  board.host.seedDefaultBranch(REPOSITORY, [], { passing: ["lint"], pending: [] });
  await board.watch(6, { ...GREEN, ...lintRed });
  await board.watch(3, { ...GREEN, ...lintRed });
  assert.deepEqual([board.host.branchUpdates.asked.map(({ url }) => url), board.round()], [[URL], null]);
});

test("HEY-278: a rerun cancelled by its own time limit, with the gate red behind it, is no pass: no flake is recorded and the worker is asked about the check", async () => {
  const board = world();
  await overrunOnce(board);
  await board.watch(15, { ...NOTHING_ON_HEAD, failing: ["gate"], failures: [{ name: "gate", detailsUrl: GATE }], failedAt: board.clock.ms + 15 * MINUTE, cancelled: [{ name: "ui", detailsUrl: jobAt(2) }] });
  assert.deepEqual([board.flakes(), board.reruns().length], [[], 1]);
  assert.match(board.round() ?? "", /ui ran 14 min, and its longest healthy run took 4.*that run was cancelled before it ended/);
});

test("HEY-278: a duplicate run's cancelled check says nothing of the rerun that passed: it is a flake, and the duplicate's gate is rerun", async () => {
  const board = world({ standing: { verdictAtHead: "approved", reviewDecision: "approved", armed: true, blocked: true } });
  await overrunOnce(board);
  const passed = { ...NOTHING_ON_HEAD, cancelled: [{ name: "ui", detailsUrl: duplicate(1) }, { name: "gate", detailsUrl: duplicate(2) }], cancelledRequired: [{ name: "gate", detailsUrl: duplicate(2) }] };
  await board.watch(5, passed);
  await board.watch(3, passed);
  assert.deepEqual([(board.flakes() as unknown[]).length, board.round(), board.checks.runReruns[0]], [1, null, [duplicate(2)]]);
});

test("HEY-278: a check that is not required and fails by itself on its rerun, after the host refused the cancel, ends the stop, with no flake and no note", async () => {
  const board = world();
  await overrunOnce(board);
  board.checks.cancelRefusal = "HTTP 502";
  const startedAt = board.clock.ms;
  await board.watch(13, { ...runningUi(2, startedAt), pendingRequired: [] });
  await board.watch(3, { ...GREEN, failures: [{ name: "ui", detailsUrl: jobAt(2) }] });
  assert.deepEqual([board.record()?.rerun?.overrun?.stage, board.card(), board.flakes(), board.round()], ["reran", null, [], null]);
});

test("HEY-278: a head whose rerun was for a lost runner, then held on a check red on main, gets no second rerun when a check runs too long, though the held check ran again between", async () => {
  const hold: CheckHead = { head: HEAD, step: "not-ours", note: "lint is red on main", rerun: { for: "code", at: START, candidates: [] } };
  const board = world({ known: hold });
  await board.watch(3, { ...runningUi(2, START), pendingRequired: ["lint"] });
  await board.watch(11, runningUi(2, START));
  await board.watch(1, CANCELLED);
  assert.deepEqual([board.reruns(), board.round() === null], [[], false]);
});

test("HEY-278: a rerun that passes while a check red on main holds the head and another is still going is recorded once that one ends", async () => {
  const LINT = { name: "lint", detailsUrl: `https://github.com/${REPOSITORY}/actions/runs/51093527407/job/5` };
  const lintRed = { failing: ["lint"], failures: [LINT] };
  const board = world({ known: { head: HEAD, step: "not-ours", note: "lint is red on main", notOurs: { lint: null }, waitingOnMain: ["lint"] }, standing: { base: "main" } });
  board.host.seedDefaultBranch(REPOSITORY, ["lint"], { passing: [], pending: [] });
  await board.watch(14, { ...runningUi(1, START), ...lintRed });
  await board.watch(3, { ...CANCELLED, ...lintRed });
  await board.watch(6, { ...GREEN, ...lintRed, pendingRequired: ["suite"] });
  await board.watch(3, { ...GREEN, ...lintRed });
  await board.watch(3, { ...GREEN, ...lintRed });
  assert.deepEqual([(board.flakes() as unknown[]).length, board.record()?.step, board.round()], [1, "not-ours", null]);
});

test("HEY-278: a hold main mends just as the rerun's pass is recorded still brings the branch up to date, and no worker is asked", async () => {
  const LINT = { name: "lint", detailsUrl: `https://github.com/${REPOSITORY}/actions/runs/51093527407/job/5` };
  const lintRed = { failing: ["lint"], failures: [LINT] };
  const board = world({ known: { head: HEAD, step: "not-ours", note: "lint is red on main", notOurs: { lint: null }, waitingOnMain: ["lint"] }, standing: { base: "main" } });
  board.host.seedDefaultBranch(REPOSITORY, ["lint"], { passing: [], pending: [] });
  await board.watch(14, { ...runningUi(1, START), ...lintRed });
  await board.watch(3, { ...CANCELLED, ...lintRed });
  await board.watch(6, { ...GREEN, ...lintRed, pendingRequired: ["suite"] });
  await board.watch(3, { ...GREEN, ...lintRed });
  board.host.seedDefaultBranch(REPOSITORY, [], { passing: ["lint"], pending: [] });
  await board.watch(3, { ...GREEN, ...lintRed });
  assert.deepEqual([board.host.branchUpdates.asked.map(({ url }) => url), board.round()], [[URL], null]);
});

test("HEY-278: a held check main has mended brings the branch up to date after an overrun, though another check is still going, and no worker is asked", async () => {
  const LINT = { name: "lint", detailsUrl: `https://github.com/${REPOSITORY}/actions/runs/51093527407/job/5` };
  const lintRed = { failing: ["lint"], failures: [LINT] };
  const board = world({ known: { head: HEAD, step: "not-ours", note: "lint is red on main", notOurs: { lint: null }, waitingOnMain: ["lint"] }, standing: { base: "main" } });
  board.host.seedDefaultBranch(REPOSITORY, ["lint"], { passing: [], pending: [] });
  await board.watch(14, { ...runningUi(1, START), ...lintRed });
  await board.watch(3, { ...CANCELLED, ...lintRed });
  board.host.seedDefaultBranch(REPOSITORY, [], { passing: ["lint"], pending: [] });
  await board.watch(6, { ...GREEN, ...lintRed, pendingRequired: ["suite"] });
  assert.deepEqual([board.host.branchUpdates.asked.map(({ url }) => url), board.round()], [[URL], null]);
});

/** The progress of a job whose newest finished step ended `ago` minutes before the clock of `board`. */
const finished = (board: World, ago: number) => ({ finishedAt: board.clock.ms - ago * MINUTE, step: "pnpm ui:test" });

test("HEY-548: a long run of a usually short check that still makes progress is left alone, and is stopped once it makes none", async () => {
  const board = world();
  board.checks.checkProgress.set(jobAt(1), { finishedAt: START + 13 * MINUTE, step: "pnpm ui:test" });
  await board.watch(14, runningUi(1, START));
  assert.deepEqual([board.checks.cancels, board.record(), board.card()], [[], undefined, null]);
  await board.watch(4, runningUi(1, START));
  assert.deepEqual(board.checks.cancels, [], "a step that ended 5 minutes ago still shows progress");
  await board.watch(1, runningUi(1, START));
  assert.deepEqual(board.checks.cancels, [[jobAt(1)]]);
  assert.equal(board.card(), `ui has run 19 min on ${AT}, with no step finished for 6 min (in "pnpm ui:test"), and its longest healthy run took 4: stopped, and it will be run again once`);
});

test("HEY-548: a check with no progress is stopped at the first watch past its limit: an old step, no finished step, an unread, refused or unsupported read", async () => {
  const stoppedCard = async (arrange: (board: World) => void): Promise<string | null> => {
    const board = world();
    arrange(board);
    await board.watch(14, runningUi(1, START));
    assert.deepEqual(board.checks.cancels, [[jobAt(1)]]);
    return board.card();
  };
  const unread = `ui has run 14 min on ${AT}, and its longest healthy run took 4 (its steps could not be read): stopped, and it will be run again once`;
  assert.equal(await stoppedCard((board) => board.checks.checkProgress.set(jobAt(1), { finishedAt: START + MINUTE, step: null })), `ui has run 14 min on ${AT}, with no step finished for 13 min, and its longest healthy run took 4: stopped, and it will be run again once`);
  assert.match(await stoppedCard((board) => board.checks.checkProgress.set(jobAt(1), { finishedAt: null, step: "Set up job" })) ?? "", /with no step finished for 14 min \(in "Set up job"\)/);
  assert.equal(await stoppedCard(() => undefined), unread);
  assert.equal(await stoppedCard((board) => { board.host.readCheckProgress = async () => { throw new Error("HTTP 502"); }; }), unread);
  assert.equal(await stoppedCard((board) => { Reflect.deleteProperty(board.host, "readCheckProgress"); }), unread);
});

test("HEY-548: the steps of a check are read only when it is over its limit", async () => {
  const board = world({ past: PAST.map((ms) => ms * 3) });
  await board.watch(17, runningUi(1, START));
  assert.deepEqual(board.host.calls.filter((call) => call.startsWith("readCheckProgress")), []);
  await board.watch(2, runningUi(1, START));
  assert.deepEqual(board.host.calls.filter((call) => call.startsWith("readCheckProgress")), [`readCheckProgress ${jobAt(1)}`]);
});

/** The seconds `host-tests (shipping)` took in the 20 newest successful `ci` runs before #3075's two stops, newest first. */
const SHIPPING_SECONDS = [3, 3, 7, 5, 3, 17, 619, 255, 259, 4, 3, 4, 4, 3, 16, 24, 5, 3, 18, 3];

/** One watch of `host-tests (shipping)` at each of `minutes` after it began, its last finished step `stepSeconds` after that, on a board with its recorded durations. */
async function shipping(stepSeconds: number, minutes: readonly number[]): Promise<World> {
  const board = world({ past: SHIPPING_SECONDS.map((seconds) => seconds * 1000) });
  board.checks.checkProgress.set(jobAt(1), { finishedAt: START + stepSeconds * 1000, step: "The host tests the change reaches, then what they left behind" });
  let at = 0;
  for (const minute of minutes) {
    await board.watch(minute - at, { ...runningUi(1, START), running: [{ name: "host-tests (shipping)", startedAt: START, detailsUrl: jobAt(1) }] });
    at = minute;
  }
  return board;
}

test("HEY-548: #3075's `host-tests (shipping)` is left alone at 12 and 12.5 minutes in both attempts, and stopped at 16", async () => {
  // First attempt: 14:47:36 to a last step at 14:48:14. Second: 15:02:16 to 15:03:09.
  for (const stepSeconds of [38, 53]) {
    assert.deepEqual((await shipping(stepSeconds, [12, 12.5])).checks.cancels, []);
    assert.deepEqual((await shipping(stepSeconds, [16])).checks.cancels, [[jobAt(1)]]);
  }
});

test("HEY-548: two checks of one name that both run long and make progress have their past durations read once each", async () => {
  const board = world({ past: PAST });
  const other = `https://github.com/${REPOSITORY}/actions/runs/77/job/1`;
  board.checks.usualDurations.set(other, PAST);
  const both = { ...NOTHING_ON_HEAD, running: [jobAt(1), other].map((detailsUrl) => ({ name: "ui", startedAt: START, detailsUrl })) };
  for (const detailsUrl of [jobAt(1), other]) board.checks.checkProgress.set(detailsUrl, { finishedAt: START + 14 * MINUTE, step: null });
  await board.watch(14, both);
  await board.watch(1, both);
  assert.equal(board.host.calls.filter((call) => call.startsWith("readUsualDurations")).length, 2);
});
