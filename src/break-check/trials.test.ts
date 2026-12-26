/** HEY-439: what each fault comes to, over made-up runs */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Fault, Run, RunEnd, RunRequest, TestReport } from "./index.types.ts";
import type { Faulty, TrialOf } from "./trials.test.types.ts";
import { batchesOf, runTrials } from "./trials.ts";

const FAULT: Fault = { file: "src/a.ts", line: 1, words: "invert `a`", start: 0, end: 1, text: "b" };
const NEAR = { test: "src/a.test.ts", distance: 1 };

/** A report in which each of `files` has one test, ended as `status`. */
const report = (files: readonly string[], status = "pass"): TestReport => ({ tests: files.map((testPath) => ({ testPath, fullName: "t", status })) });
const ended = (end: Partial<RunEnd> & Pick<RunEnd, "report">): RunEnd => ({ stopped: null, wallMs: 1000, ...end });

/** The unbroken runs pass, and a faulty one ends as `faulty` says. */
const running = (faulty: Faulty): Run => async (request: RunRequest): Promise<RunEnd> =>
  (request.fault === null ? ended({ report: report(request.files) }) : faulty(request));

/** The outcome of one fault that `tests` reach, with the clock `now` and the `run` of each request. */
async function outcomeOf({ run, tests = [NEAR], now = () => 0 }: TrialOf) {
  const { tried } = await runTrials({ faults: [FAULT], tests: { "src/a.ts": tests }, jobs: 1, deadline: 10, now, run });
  return tried[0]!.outcome;
}

test("HEY-439: a test that passed and now fails is a catch, and every test passing is not caught", async () => {
  assert.deepEqual(await outcomeOf({ run: running(({ files }) => ended({ report: report(files, "fail") })) }), { kind: "caught" });
  assert.deepEqual(await outcomeOf({ run: running(({ files }) => ended({ report: report(files) })) }), { kind: "not-caught", isSkipped: false });
});

test("HEY-439: a test skipped with the fault is not a catch, and is said", async () => {
  assert.deepEqual(await outcomeOf({ run: running(({ files }) => ended({ report: report(files, "skip") })) }), { kind: "not-caught", isSkipped: true });
});

test("HEY-439: a file no test reaches is NO TEST", async () => {
  assert.deepEqual(await outcomeOf({ run: running(() => assert.fail("nothing runs")), tests: [] }), { kind: "no-test" });
});

test("HEY-439: a run stopped by its own memory or time limit is caught, with three times the unbroken run as the time", async () => {
  for (const limit of ["memory", "time"] as const) {
    assert.deepEqual(await outcomeOf({ run: running(() => ended({ stopped: limit, report: null })) }), { kind: "limit", limit, limitMs: 3000 });
  }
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
  assert.deepEqual(tried[0]!.outcome, { kind: "not-caught", isSkipped: false });
  assert.deepEqual(bails, [false]);
});

test("HEY-439: the nearest tests passing before the time ends is NOT CAUGHT by K of M", async () => {
  let clock = 0;
  const run = running(({ files }) => {
    clock = 10;
    return ended({ report: report(files) });
  });
  const tests = [NEAR, { test: "src/far.test.ts", distance: 3 }];
  assert.deepEqual(await outcomeOf({ run, tests, now: () => clock }), { kind: "partial", ran: 1, of: 2, isSkipped: false });
});

test("HEY-439: the changed and directly importing tests run first, then the rest by distance, eight to a run", () => {
  const far = Array.from({ length: 9 }, (_, index) => ({ test: `src/far-${index}.test.ts`, distance: 2 }));
  const batches = batchesOf([...far, { test: "src/farther.test.ts", distance: 4 }, NEAR, { test: "src/own.test.ts", distance: 0 }]);
  assert.deepEqual(batches[0], ["src/own.test.ts", "src/a.test.ts"]);
  assert.deepEqual(batches.map((batch) => batch.length), [2, 8, 2]);
  assert.equal(batches[2]![1], "src/farther.test.ts");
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
  assert.deepEqual(tried[0]!.outcome, { kind: "no-test" });
});
