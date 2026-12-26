// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the clock are injected
/** module: HEY-264 -- a run waits on one job or one artifact of a CI run, and a wait on a whole run that no runner takes wakes the worker once */
import { test } from "node:test";
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { CiJob, CiRun } from "../../../plugins/contracts/code-host.ts";
import { poolFixture } from "../pool-fixture.ts";
import { herdrName } from "../pool.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";

const NAME = herdrName("NBF-1");
const PANE = "w1:p1";
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 22, 13, 0, 0);
const REPO = "a11ign/announcement-emulator";
const KEY = `${REPO}#9`;
const ARTIFACT = "keep-darwin-arm64";
const at = (minutes: number): string => new Date(T0 + minutes * MIN).toISOString();
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const job = (name: string, status: CiJob["status"], conclusion: string | null = null): CiJob => ({ name, status, conclusion, completedAt: null, queuedAt: at(0) });
const DEMO = job("demo", "queued");
const run = (jobList: readonly CiJob[], over: Partial<CiRun> = {}): CiRun => ({
  status: "queued", conclusion: null, url: `https://github.com/${REPO}/actions/runs/9`, name: "spike", jobs: { done: jobList.filter((each) => each.status === "completed").length, total: jobList.length }, attempt: 3, startedAt: at(0), jobList, ...over,
});

/** NBF-1 declared `waitingOn` over the run `first`, and went idle: the pool, its fakes and the clock a test moves. */
async function waitingRun(waitingOn: unknown, first: CiRun) {
  let clock = T0;
  const codeHost = createFakeCodeHost();
  codeHost.ciRuns.runs.set(KEY, first);
  const made = poolFixture({ now: () => clock });
  const refuse = { left: 0 };
  const herdr = (arguments_: string[]): string => {
    if (arguments_.includes("prompt") && arguments_.includes(PANE) && refuse.left > 0) { refuse.left -= 1; throw new Error("herdr exited 1: the pane is busy"); }
    return made.herdr.run(arguments_);
  };
  let pool = made.restart({ codeHost, herdr });
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  const file = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
  const declare = async () => {
    writeFileSync(file, JSON.stringify({ kind: "working", reason: "waiting on CI", waitingOn }));
    utimesSync(file, new Date(clock), new Date(clock));
    made.status.set(NAME, "idle");
    await pool.tick();
    await flush();
  };
  await declare();
  const prompts = () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.includes(PANE)).map((arguments_) => String(arguments_.at(-1))).filter((text) => text.startsWith("Your wait") || text.startsWith("What you waited"));
  const pass = async () => {
    clock += MIN;
    await pool.tick();
    await flush();
  };
  const passes = async (count: number) => { for (let i = 0; i < count; i += 1) await pass(); };
  const set = (next: CiRun) => codeHost.ciRuns.runs.set(KEY, next);
  const upload = (createdAt: string) => codeHost.ciRuns.artifacts.set(KEY, [{ name: ARTIFACT, createdAt, expired: false }]);
  const restart = () => { pool = made.restart({ codeHost, herdr }); };
  return { codeHost, refuse, declare, prompts, passes, set, upload, restart, working: () => made.entry("NBF-1").working };
}

const artifactWait = [{ ciRun: KEY, artifact: ARTIFACT }];
const jobWait = [{ ciRun: KEY, job: "build" }];

test("HEY-264: an artifact that appears while other jobs are queued wakes the worker once", async () => {
  const waiting = await waitingRun(artifactWait, run([job("build", "in_progress"), DEMO]));
  await waiting.passes(3);
  assert.deepEqual(waiting.prompts(), []);
  assert.match(waiting.working()?.waitText ?? "", /^Waiting on artifact keep-darwin-arm64 of CI run a11ign\/announcement-emulator#9 \(not there yet; run queued, 0 of 2 jobs\)/);
  waiting.upload(at(2));
  await waiting.passes(5);
  assert.equal(waiting.prompts().length, 1);
  assert.match(waiting.prompts()[0], /^What you waited on has finished: artifact keep-darwin-arm64 of CI run a11ign\/announcement-emulator#9 is there/);
});

test("HEY-264: a job that succeeds wakes the worker while other jobs are queued", async () => {
  const waiting = await waitingRun(jobWait, run([job("build", "in_progress"), DEMO]));
  await waiting.passes(3);
  assert.deepEqual(waiting.prompts(), []);
  waiting.set(run([job("build", "completed", "success"), DEMO]));
  await waiting.passes(4);
  assert.equal(waiting.prompts().length, 1);
  assert.match(waiting.prompts()[0], /job build of CI run a11ign\/announcement-emulator#9 concluded success/);
});

test("HEY-264: a job that fails wakes the worker with its conclusion while other jobs go on", async () => {
  const waiting = await waitingRun(jobWait, run([job("build", "in_progress"), DEMO]));
  waiting.set(run([job("build", "completed", "failure"), job("other", "in_progress")], { status: "in_progress" }));
  await waiting.passes(4);
  assert.equal(waiting.prompts().length, 1);
  assert.match(waiting.prompts()[0], /^Your wait failed: job build of CI run a11ign\/announcement-emulator#9 concluded failure: /);
});

test("HEY-264: a run that ends without the artifact wakes the worker and says so", async () => {
  const waiting = await waitingRun(artifactWait, run([DEMO]));
  await waiting.passes(2);
  waiting.set(run([job("demo", "completed", "success")], { status: "completed", conclusion: "success" }));
  await waiting.passes(4);
  assert.equal(waiting.prompts().length, 1);
  assert.match(waiting.prompts()[0], /^Your wait failed: artifact keep-darwin-arm64 of CI run a11ign\/announcement-emulator#9: the run concluded success without it: https/);
});

test("HEY-264: an artifact of an older attempt does not count, and the run's end says it is there", async () => {
  const waiting = await waitingRun(artifactWait, run([DEMO]));
  waiting.upload(at(-30));
  await waiting.passes(5);
  assert.deepEqual(waiting.prompts(), []);
  waiting.set(run([job("demo", "completed", "success")], { status: "completed", conclusion: "success" }));
  await waiting.passes(3);
  assert.equal(waiting.prompts().length, 1);
  assert.match(waiting.prompts()[0], /without it; an artifact of that name exists from an older attempt/);
});

const STUCK = run([job("lint", "completed", "success"), job("trace", "completed", "failure"), DEMO]);

test("HEY-264: a stuck run wakes a whole-run wait once, survives a re-declaration and a restart, and its end still wakes", async () => {
  const waiting = await waitingRun([{ ciRun: KEY }], STUCK);
  await waiting.passes(14);
  assert.deepEqual(waiting.prompts(), [], "not yet 15 minutes");
  await waiting.passes(4);
  assert.equal(waiting.prompts().length, 1);
  assert.match(waiting.prompts()[0], /is stuck on attempt 3: done: trace \(failure\), lint \(success\); no runner: demo \(queued 1\d min\): https/);
  assert.match(waiting.prompts()[0], /you may declare the run again/);
  assert.doesNotMatch(waiting.prompts()[0], /do not declare the same wait again/);
  await waiting.declare();
  await waiting.passes(5);
  waiting.restart();
  await waiting.passes(5);
  assert.equal(waiting.prompts().length, 1);
  assert.equal(waiting.working()?.stalled, undefined);
  waiting.set(run([job("demo", "completed", "success")], { status: "completed", conclusion: "failure" }));
  await waiting.passes(3);
  assert.equal(waiting.prompts().length, 2);
  assert.match(waiting.prompts()[1], /concluded failure/);
});

test("HEY-264: a run that completes before a re-declared wait is first read still wakes the worker", async () => {
  const waiting = await waitingRun([{ ciRun: KEY }], STUCK);
  await waiting.passes(18);
  assert.equal(waiting.prompts().length, 1);
  waiting.set(run([job("demo", "completed", "success")], { status: "completed", conclusion: "success" }));
  await waiting.declare();
  await waiting.passes(3);
  assert.equal(waiting.prompts().length, 2);
  assert.equal(waiting.working()?.stalled, undefined);
});

test("HEY-264: a new attempt of a run that is stuck again is told of again", async () => {
  const waiting = await waitingRun([{ ciRun: KEY }], STUCK);
  await waiting.passes(18);
  await waiting.declare();
  waiting.set({ ...STUCK, attempt: 4 });
  await waiting.passes(4);
  assert.equal(waiting.prompts().length, 2);
});

test("HEY-264: a stuck prompt herdr refuses is offered again", async () => {
  const waiting = await waitingRun([{ ciRun: KEY }], STUCK);
  waiting.refuse.left = 1;
  await waiting.passes(22);
  assert.equal(waiting.prompts().length, 1);
  assert.match(waiting.prompts()[0], /is stuck on attempt 3/);
});

test("HEY-264: a completed run declared again after a re-run that is already stuck wakes the worker, and does not stall it", async () => {
  const waiting = await waitingRun([{ ciRun: KEY }], run([job("demo", "completed", "failure")], { status: "completed", conclusion: "failure", attempt: 2 }));
  await waiting.passes(2);
  assert.equal(waiting.prompts().length, 1);
  waiting.set(STUCK);
  await waiting.passes(20);
  await waiting.declare();
  await waiting.passes(3);
  assert.equal(waiting.prompts().length, 2);
  assert.match(waiting.prompts()[1], /is stuck on attempt 3/);
  assert.equal(waiting.working()?.stalled, undefined);
});
