/** HEY-439: what each fault comes to, over made-up runs */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Fault, Run, RunEnd, RunRequest, TestReport, Tried } from "./index.types.ts";
import type { ChangedTrial, Faulty, HelpingWith, TrialOf, WholeCommandOf } from "./trials.test.types.ts";
import { batchesOf, runTrials } from "./trials.ts";
import type { Helpers } from "./trials.types.ts";

const FAULT: Fault = { file: "src/a.ts", line: 1, words: "invert `a`", start: 0, end: 1, text: "b" };
const NEAR = { test: "src/a.test.ts", distance: 1 };

/** A report in which each of `files` has one test, ended as `status`. */
const report = (files: readonly string[], status = "pass"): TestReport => ({ tests: files.map((testPath) => ({ testPath, fullName: "t", status })) });
const ended = (end: Partial<RunEnd> & Pick<RunEnd, "report">): RunEnd => ({ stopped: null, wallMs: 1000, ...end });

/** The unbroken runs pass, and a faulty one ends as `faulty` says. */
const running = (faulty: Faulty): Run => async (request: RunRequest): Promise<RunEnd> =>
  (request.fault === null ? ended({ report: report(request.files) }) : faulty(request));

/** The outcome of one fault whose faulty runs end as `ends` in turn, and how many there were. */
async function crowdedOutcome(ends: ReadonlyArray<Partial<RunEnd>>) {
  let count = 0;
  const run = running(({ files }) => ended({ report: report(files), ...ends[count++] }));
  return { outcome: await outcomeOf({ run }), count };
}

/** The outcome of one fault that `tests` reach, with the clock `now` and the `run` of each request. */
async function outcomeOf({ run, tests = [NEAR], now = () => 0 }: TrialOf) {
  const { tried } = await runTrials({ faults: [FAULT], tests: { "src/a.ts": tests }, jobs: 1, deadline: 10, now, run });
  return tried[0].outcome;
}

test("HEY-439: a test that passed and now fails is a catch, and every test passing is not caught", async () => {
  assert.deepEqual(await outcomeOf({ run: running(({ files }) => ended({ report: report(files, "fail") })) }), { kind: "caught" });
  assert.deepEqual(await outcomeOf({ run: running(({ files }) => ended({ report: report(files) })) }), { kind: "not-caught", isSkipped: false, already: { names: [], unnamed: 0 } });
});

test("HEY-439: a test skipped with the fault is not a catch, and is said", async () => {
  assert.deepEqual(await outcomeOf({ run: running(({ files }) => ended({ report: report(files, "skip") })) }), { kind: "not-caught", isSkipped: true, already: { names: [], unnamed: 0 } });
});

test("HEY-439: a file no test reaches is NO TEST", async () => {
  assert.deepEqual(await outcomeOf({ run: running(() => assert.fail("nothing runs")), tests: [] }), { kind: "no-test" });
});

test("HEY-439: a run stopped by its own memory or time limit is caught, with three times the unbroken run as the time", async () => {
  for (const limit of ["memory", "time"] as const) {
    assert.deepEqual(await outcomeOf({ run: running(() => ended({ stopped: limit, report: null })) }), { kind: "limit", limit, limitMs: 3000 });
  }
});

test("HEY-508: the time limit the run was held to is the one in the outcome", async () => {
  const run = running(() => ended({ stopped: "time", report: null, timeLimitMs: 12_000 }));
  assert.deepEqual(await outcomeOf({ run }), { kind: "limit", limit: "time", limitMs: 12_000 });
});

test("HEY-439: a run that dies before its first test, or whose test file does not load, is NOT RUN", async () => {
  assert.deepEqual(await outcomeOf({ run: running(() => ended({ report: null })) }), { kind: "not-run", why: "the run failed before any test started" });
  const two = [NEAR, { test: "src/b.test.ts", distance: 1 }];
  assert.deepEqual(await outcomeOf({ run: running(() => ended({ report: report(["src/b.test.ts"]) })), tests: two }), { kind: "not-run", why: "a test file did not load" });
});

test("HEY-439: a kernel kill below the limit, a pause and the end of the whole time are each NOT RUN", async () => {
  const whys = { host: "the host stopped the run", paused: "the host paused break-check during the run", deadline: "the time for the whole run ended" } as const;
  for (const [stopped, why] of Object.entries(whys) as Array<[keyof typeof whys, string]>) {
    assert.deepEqual(await outcomeOf({ run: running(() => ended({ stopped, report: null })) }), { kind: "not-run", why });
  }
  assert.deepEqual(await outcomeOf({ run: running(() => assert.fail("nothing runs")), now: () => 10 }), { kind: "not-run", why: whys.deadline });
});

/** Runs in which even the unbroken one reaches the memory limit. */
const outOfMemory: Run = async () => ended({ stopped: "memory", report: null });

test("HEY-439: an unbroken run that reaches the memory limit makes its faults NOT RUN and says to pass a larger --memory", async () => {
  const run = outOfMemory;
  const { tried, problems } = await runTrials({ faults: [FAULT, FAULT], tests: { "src/a.ts": [NEAR] }, jobs: 2, deadline: 10, now: () => 0, run });
  assert.deepEqual(problems, ["the unbroken run of src/a.test.ts reached the memory limit: pass a larger --memory"]);
  assert.deepEqual(tried.map(({ outcome }) => outcome.kind), ["not-run", "not-run"]);
});

/** Runs in which `src/red.test.ts` always fails, noting in `bails` whether each faulty one stops at a failure. */
const oneRed = (bails: boolean[]): Run => async ({ fault, files, bail }: RunRequest) => {
  if (fault !== null) bails.push(bail);
  return ended({ report: { tests: files.map((testPath) => ({ testPath, fullName: "t", status: testPath === "src/red.test.ts" ? "fail" : "pass" })) } });
};

test("HEY-439: a test that fails with no fault is left out and named, and the run then does not stop at the first failure", async () => {
  const bails: boolean[] = [];
  const two = [NEAR, { test: "src/red.test.ts", distance: 1 }];
  const run = oneRed(bails);
  const { tried, alreadyFailing } = await runTrials({ faults: [FAULT], tests: { "src/a.ts": two }, jobs: 1, deadline: 10, now: () => 0, run });
  assert.deepEqual(alreadyFailing, ["src/red.test.ts > t"]);
  assert.deepEqual(tried[0].outcome, { kind: "not-caught", isSkipped: false, already: { names: [], unnamed: 0 } });
  assert.deepEqual(bails, [false]);
});

test("HEY-439: the nearest tests passing before the time ends is NOT CAUGHT by K of M", async () => {
  let clock = 0;
  const run = running(({ files }) => {
    clock = 10;
    return ended({ report: report(files) });
  });
  const tests = [NEAR, { test: "src/far.test.ts", distance: 3 }];
  assert.deepEqual(await outcomeOf({ run, tests, now: () => clock }), { kind: "partial", ran: 1, of: 2, isSkipped: false, unverdicted: 0, already: { names: [], unnamed: 0 } });
});

test("HEY-439: the changed and directly importing tests run first, then the rest by distance, eight to a run", () => {
  const far = Array.from({ length: 9 }, (_, index) => ({ test: `src/far-${index}.test.ts`, distance: 2 }));
  const batches = batchesOf([...far, { test: "src/farther.test.ts", distance: 4 }, NEAR, { test: "src/own.test.ts", distance: 0 }]);
  assert.deepEqual(batches[0], ["src/own.test.ts", "src/a.test.ts"]);
  assert.deepEqual(batches.map((batch) => batch.length), [2, 8, 2]);
  assert.equal(batches[2][1], "src/farther.test.ts");
});

test("HEY-439: every fault gets its nearest tests before any fault gets farther ones", async () => {
  const asked: string[] = [];
  const run: Run = async ({ fault, files }) => {
    if (fault !== null) asked.push(`${fault.words} ${files[0]}`);
    return ended({ report: report(files) });
  };
  const tests = { "src/a.ts": [NEAR, { test: "src/far.test.ts", distance: 2 }] };
  await runTrials({ faults: [{ ...FAULT, words: "one" }, { ...FAULT, words: "two" }], tests, jobs: 1, deadline: 10, now: () => 0, run });
  assert.deepEqual(asked, [`one ${NEAR.test}`, `two ${NEAR.test}`, "one src/far.test.ts", "two src/far.test.ts"]);
});

/** Runs that cannot be made at all. */
const unstartable: Run = async () => {
  throw new Error("no runner");
};

test("HEY-439: a run that cannot be made ends the trials with its reason, and a file with no list of tests is NO TEST", async () => {
  const trials = { faults: [FAULT], jobs: 1, deadline: 10, now: () => 0, run: unstartable };
  await assert.rejects(runTrials({ ...trials, tests: { "src/a.ts": [NEAR] } }), /no runner/);
  const { tried } = await runTrials({ ...trials, tests: {} });
  assert.deepEqual(tried[0].outcome, { kind: "no-test" });
});

test("HEY-505: a whole command that fails with no fault is run ONCE, and no fault is tried or settled", async () => {
  const { asked, settled, results } = await wholeCommand({ end: { report: report([NEAR.test], "fail"), tail: "no network" } });
  assert.deepEqual(asked, [null]);
  assert.deepEqual(settled, []);
  assert.deepEqual(results, { tried: [], alreadyFailing: [], problems: [], broken: { why: "the unbroken run of src/a.test.ts failed or ran no test", tail: "no network" } });
});

/** A whole command whose unbroken run is ended as `stopped` is run once, and the trial ends saying `why`. */
async function assertEndsTrials(stopped: "memory" | "host" | "paused", why: string): Promise<void> {
  const { asked, results } = await wholeCommand({ end: { stopped, report: null } });
  assert.deepEqual(asked, [null]);
  assert.deepEqual(results.broken, { why, tail: "" });
}

/** A trial of a whole command with two jobs, whose unbroken run ends as `end`, over `faults` (three by default) and by the clock `now`: what was asked of it, what was settled, and what came of it. */
async function wholeCommand({ end = {}, faults = [FAULT, FAULT, FAULT], now = () => 0 }: WholeCommandOf) {
  const asked: Array<Fault | null> = [];
  const settled: Tried[] = [];
  const run: Run = async ({ fault, files }) => {
    asked.push(fault);
    return ended({ report: report(files), ...((fault === null) && end) });
  };
  const onSettled = (each: Tried): void => void settled.push(each);
  const results = await runTrials({ faults, tests: { "src/a.ts": [NEAR] }, isWholeCommand: true, jobs: 2, deadline: 10, now, run, onSettled });
  return { asked, settled, results };
}

test("HEY-505: an unbroken run of a whole command that the memory limit, the host or a pause ends, ends the trials", async () => {
  await assertEndsTrials("memory", "the unbroken run of src/a.test.ts reached the memory limit: pass a larger --memory");
  await assertEndsTrials("host", "the host stopped the run");
  await assertEndsTrials("paused", "the host paused break-check during the run");
});

/** The one fault of a whole command whose time ends, as `trial` has it, is NOT RUN, and nothing is said of the command. */
async function assertOutOfTime(trial: WholeCommandOf): Promise<void> {
  const { results } = await wholeCommand({ ...trial, faults: [FAULT] });
  assert.equal(results.broken, undefined);
  assert.deepEqual(results.tried[0].outcome, { kind: "not-run", why: "the time for the whole run ended" });
}

test("HEY-505: the end of the whole time says nothing of the command: its faults are NOT RUN", async () => {
  await assertOutOfTime({ end: { stopped: "deadline", report: null } });
  let clock = 0;
  await assertOutOfTime({ end: { report: null }, now: () => clock++ * 10 });
  const late = await wholeCommand({ now: () => 10 });
  assert.deepEqual(late.asked, []);
});

test("HEY-505: a usable command is run once without a fault, and a run with no runnable fault makes no run", async () => {
  const usable = await wholeCommand({});
  assert.deepEqual(usable.asked, [null, FAULT, FAULT, FAULT]);
  assert.equal(usable.results.broken, undefined);
  const unrunnable = await wholeCommand({ end: { report: null }, faults: [{ ...FAULT, unrunnable: "does not parse" }] });
  assert.deepEqual(unrunnable.asked, []);
  assert.deepEqual(unrunnable.results.tried[0].outcome, { kind: "not-run", why: "does not parse" });
});

const FAR = { test: "src/far.test.ts", distance: 9 };
const nears = (count: number, distance = 1) => Array.from({ length: count }, (_, index) => ({ test: `src/near-${index}.test.ts`, distance }));

test("HEY-515: a changed test is in the first run however far it is, and shares it with no unchanged one", () => {
  const batches = batchesOf([...nears(9), FAR], { file: "src/a.ts", changed: new Set([FAR.test, "src/unreached.test.ts"]) });
  assert.deepEqual(batches[0], [FAR.test]);
  assert.deepEqual(batches.map((batch) => batch.length), [1, 8, 1]);
});

test("HEY-515: the changed tests are nearest first among themselves, eight to a run", () => {
  const changed = [FAR, ...nears(8, 2)];
  const batches = batchesOf([NEAR, ...changed], { changed: new Set(changed.map(({ test }) => test)) });
  assert.deepEqual(batches.map((batch) => batch.length), [8, 1, 1]);
  assert.deepEqual(batches[1], [FAR.test]);
});

test("HEY-515: the test named after the source and beside it is tried with the near ones, one of its name elsewhere is not", () => {
  const middle = nears(1, 2);
  for (const name of ["src/publish.test.ts", "src/publish.test.tsx"]) {
    const batches = batchesOf([...middle, { test: name, distance: 5 }, NEAR], { file: "src/publish.ts" });
    assert.deepEqual(batches, [[NEAR.test, name], ["src/near-0.test.ts"]]);
  }
  const elsewhere = batchesOf([...middle, { test: "src/other/publish.test.ts", distance: 5 }, NEAR], { file: "src/publish.ts" });
  assert.deepEqual(elsewhere, [[NEAR.test], ["src/near-0.test.ts", "src/other/publish.test.ts"]]);
});

/** The one fault of a trial that `tests` reach, whose changed test is `FAR`: it ends as `unbroken` without the fault, and the time ends after `ends` runs with it. */
async function changedOutcome({ unbroken = "pass", ends = Infinity, tests = [NEAR, FAR] }: ChangedTrial) {
  let runs = 0;
  const run: Run = async ({ fault, files }) => {
    if (fault === null) return ended({ report: unbroken === "none" && files.includes(FAR.test) ? { tests: [] } : report(files, files.includes(FAR.test) ? unbroken : "pass") });
    runs += 1;
    return ended({ report: report(files) });
  };
  const { tried, problems } = await runTrials({ faults: [FAULT], tests: { "src/a.ts": tests }, changed: new Set([FAR.test]), jobs: 1, deadline: 10, now: () => (runs >= ends ? 10 : 0), run });
  return { outcome: tried[0].outcome, problems };
}

test("HEY-515: a row cut short says how many changed tests gave no verdict, and none once they all did", async () => {
  const more = [FAR, ...nears(9)];
  const { outcome } = await changedOutcome({ ends: 1, tests: more });
  assert.deepEqual(outcome, { kind: "partial", ran: 1, of: 10, isSkipped: false, unverdicted: 0, already: { names: [], unnamed: 0 } });
  const blind = await changedOutcome({ unbroken: "skip", ends: 2, tests: more });
  assert.deepEqual(blind.outcome, { kind: "partial", ran: 8, of: 10, isSkipped: false, unverdicted: 1, already: { names: ["src/far.test.ts > t"], unnamed: 0 } });
});

test("HEY-515: a changed test whose run without the fault cannot be used does not settle the fault: the others are still tried", async () => {
  const { outcome, problems } = await changedOutcome({ unbroken: "none" });
  assert.deepEqual(outcome, { kind: "partial", ran: 1, of: 2, isSkipped: false, unverdicted: 1, already: { names: [], unnamed: 0 } });
  assert.deepEqual(problems, ["the unbroken run of src/far.test.ts gave no test result"]);
});

test("HEY-515: where only the changed tests reach the file and cannot be used, the fault is NOT RUN with why", async () => {
  const { outcome } = await changedOutcome({ unbroken: "none", tests: [FAR] });
  assert.deepEqual(outcome, { kind: "not-run", why: "the unbroken run of src/far.test.ts gave no test result" });
});

test("HEY-515: after an unusable changed run, others that all cannot say anything leave the fault NOT RUN with the first why", async () => {
  const run: Run = async ({ fault, files }) => {
    if (fault === null && files.includes(FAR.test)) return ended({ report: { tests: [] } });
    return ended({ report: report(files, "skip") });
  };
  const { tried } = await runTrials({ faults: [FAULT], tests: { "src/a.ts": [NEAR, FAR] }, changed: new Set([FAR.test]), jobs: 1, deadline: 10, now: () => 0, run });
  assert.deepEqual(tried[0].outcome, { kind: "not-run", why: "the unbroken run of src/far.test.ts gave no test result" });
});

test("HEY-515: an unchanged test whose run without the fault cannot be used settles the fault at once", async () => {
  const run: Run = async ({ fault, files }) => ended({ report: fault === null && files.includes(NEAR.test) ? { tests: [] } : report(files, fault === null ? "pass" : "fail") });
  assert.deepEqual(await outcomeOf({ run, tests: [NEAR, FAR] }), { kind: "not-run", why: "the unbroken run of src/a.test.ts gave no test result" });
});

test("HEY-515: the test beside the fault's file is in its first run, however far it is", async () => {
  const firsts: Array<readonly string[]> = [];
  const run: Run = async ({ fault, files }) => {
    if (fault !== null) firsts.push(files);
    return ended({ report: report(files, fault === null ? "pass" : "fail") });
  };
  await outcomeOf({ run, tests: [{ test: "src/a.test.ts", distance: 4 }, { test: "src/between.test.ts", distance: 2 }] });
  assert.deepEqual(firsts, [["src/a.test.ts"]]);
});

/** Helpers that add `adding` further jobs as the trial starts, want them while `isWanted` says, and make their copies by `prepare`. */
function helping({ adding = 2, isWanted = () => true, prepare = async (_job: number) => true }: HelpingWith = {}) {
  const left: string[] = [];
  const leaving = (): void => void left.push("left");
  const helpers: Helpers = {
    join: (team) => {
      for (let count = 0; count < adding; count++) team.add();
      return leaving;
    },
    isWanted, prepare,
  };
  return { helpers, left };
}

const TWO_NEARS = { "src/a.ts": [NEAR] };
const faults = (count: number): Fault[] => Array.from({ length: count }, (_, at) => ({ ...FAULT, words: `fault ${at}` }));

/** The jobs that ran a fault, over a trial of `count` faults with one first job and `helpers`, by `run` where one is given, and what came of each. */
async function jobsWith(count: number, helpers: Helpers, run?: Run) {
  const jobs: number[] = [];
  const underWay: Array<number | undefined> = [];
  const passing: Run = running(({ files, job }) => {
    jobs.push(job);
    return ended({ report: report(files) });
  });
  const { tried } = await runTrials({ faults: faults(count), tests: TWO_NEARS, jobs: 1, deadline: 10, now: () => 0, run: run ?? passing, helpers, onSettled: (_tried, live) => void underWay.push(live) });
  return { jobs, tried, underWay };
}

const failingInTheFurtherJob: Run = async ({ job, files }) => {
  if (job === 1) throw new Error("no copy");
  return ended({ report: report(files) });
};

const slowInTheFurtherJob: Run = async ({ job, files }) => {
  if (job === 1) await new Promise((done) => setTimeout(done, 20));
  return ended({ report: report(files) });
};

test("HEY-533: further jobs are started beside the first, take one fault each at a time, and every fault is settled", async () => {
  const { helpers, left } = helping();
  const { jobs, tried, underWay } = await jobsWith(9, helpers);
  assert.deepEqual([[...new Set(jobs)].toSorted((a, b) => a - b), tried.length, left], [[0, 1, 2], 9, ["left"]]);
  assert.equal(underWay[0], 3);
});

test("HEY-533: a further job that is no longer wanted ends, and the first one takes what waits", async () => {
  const asked: boolean[] = [true, true, false];
  const { helpers } = helping({ adding: 1, isWanted: () => asked.shift() === true });
  const { jobs, tried } = await jobsWith(6, helpers);
  assert.deepEqual([jobs.filter((job) => job === 1).length, tried.length], [1, 6]);
});

test("HEY-533: a further job whose copy cannot be made takes no fault, and each is still tried", async () => {
  const { helpers } = helping({ prepare: async () => false });
  const { jobs, tried } = await jobsWith(4, helpers);
  assert.deepEqual([[...new Set(jobs)], tried.map(({ outcome }) => outcome.kind)], [[0], Array.from({ length: 4 }, () => "not-caught")]);
});

test("HEY-533: an error in a further job ends the check as one in a first job does", async () => {
  const { helpers } = helping({ adding: 1 });
  await assert.rejects(jobsWith(5, helpers, failingInTheFurtherJob), /no copy/);
});

test("HEY-533: a fault a further job puts back after the first one is gone is still tried", async () => {
  const asked: boolean[] = [true, true];
  const { helpers } = helping({ adding: 1, isWanted: () => asked.shift() === true });
  const far = { test: "src/far.test.ts", distance: 9 };
  const { tried } = await runTrials({ faults: faults(2), tests: { "src/a.ts": [NEAR, far] }, jobs: 1, deadline: 10, now: () => 0, run: slowInTheFurtherJob, helpers });
  assert.deepEqual(tried.map(({ outcome }) => outcome.kind), ["not-caught", "not-caught"]);
});

const CROWDED: Partial<RunEnd> = { stopped: "time", report: null, isCrowded: true };

test("HEY-533: a time limit on a crowded host is tried once more, and a second one is NOT RUN", async () => {
  assert.deepEqual(await crowdedOutcome([CROWDED, CROWDED]), { outcome: { kind: "not-run", why: "the host was too busy for its time limit" }, count: 2 });
  assert.deepEqual(await crowdedOutcome([CROWDED, {}]), { outcome: { kind: "not-caught", isSkipped: false, already: { names: [], unnamed: 0 } }, count: 2 });
});

test("HEY-533: a time limit on a host that was not crowded is caught as before", async () => {
  assert.deepEqual(await crowdedOutcome([{ stopped: "time", report: null }]), { outcome: { kind: "limit", limit: "time", limitMs: 3000 }, count: 1 });
});

test("HEY-533: after a crowded run, the next batch of tests has its own second try", async () => {
  const tests = [NEAR, { test: "src/far.test.ts", distance: 9 }];
  let count = 0;
  const ends = [CROWDED, {}, CROWDED, {}];
  const run = running(({ files }) => ended({ report: report(files), ...ends[count++] }));
  assert.deepEqual(await outcomeOf({ run, tests }), { kind: "not-caught", isSkipped: false, already: { names: [], unnamed: 0 } });
  assert.equal(count, 4);
});

test("HEY-533: a further job that is no longer wanted by the time its copy is made takes no fault", async () => {
  const asked: boolean[] = [true, false];
  const { helpers } = helping({ adding: 1, isWanted: () => asked.shift() === true });
  const { jobs, tried } = await jobsWith(3, helpers);
  assert.deepEqual([[...new Set(jobs)], tried.length], [[0], 3]);
});

/** The test named `t` of each of `files` passes, and beside it `src/own.test.ts > needs home` is skipped, with a fault or without. */
const withSkipped: Run = async ({ files }) => ended({ report: { tests: [...(report(files).tests ?? []), { testPath: "src/own.test.ts", fullName: "needs home", status: "skip" }] } });
const NINE = nears(9);
const SKIPPED_ONCE = { names: ["src/own.test.ts > needs home"], unnamed: 0 };

test("HEY-671: a test skipped with no fault reaches the not-caught outcome, once over every batch", async () => {
  assert.deepEqual(await outcomeOf({ run: withSkipped, tests: NINE }), { kind: "not-caught", isSkipped: false, already: SKIPPED_ONCE });
});

test("HEY-671: it reaches a partial outcome too", async () => {
  let count = 0;
  const run: Run = async (request) => (request.fault !== null && count++ > 0 ? ended({ stopped: "host", report: null }) : withSkipped(request));
  assert.deepEqual(await outcomeOf({ run, tests: NINE }), { kind: "partial", ran: 8, of: 9, isSkipped: false, unverdicted: 0, already: SKIPPED_ONCE });
});

/** Every run has one test of each of `statuses`, named by it. */
const endingAs = (...statuses: string[]): Run => async ({ files }) => ended({ report: { tests: statuses.map((status) => ({ testPath: files[0], fullName: status, status })) } });

test("HEY-671: where every test that reaches the file is skipped, that is why it is not run; one that fails is not skipped", async () => {
  assert.deepEqual(await outcomeOf({ run: endingAs("skip") }), { kind: "not-run", why: "every test that reaches it is skipped, also with no fault" });
  for (const run of [endingAs("skip", "fail"), endingAs("todo")]) assert.deepEqual(await outcomeOf({ run }), { kind: "not-run", why: "no test that reaches it passes without the fault" });
});

test("HEY-671: a command whose tests are all skipped cannot run, and says so", async () => {
  const { results } = await wholeCommand({ end: { report: { tests: [], isAllSkipped: true }, tail: "ℹ skipped 1" } });
  assert.deepEqual(results.broken, { why: "every test of src/a.test.ts was skipped", tail: "ℹ skipped 1" });
});

test("HEY-671: output that could not be counted in one batch is still said after one that could", async () => {
  const run: Run = async ({ files }) => ended({ report: { ...report(files), isUncounted: files.includes(NINE[0].test) } });
  assert.deepEqual(await outcomeOf({ run, tests: NINE }), { kind: "not-caught", isSkipped: false, already: { names: [], unnamed: 0, isUncounted: true } });
});
