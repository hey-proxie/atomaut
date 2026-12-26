// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure functions over plain values
/** module: HEY-264 -- when a run, a job or an artifact waited on is over, and what is said of it */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CiJob, CiRun } from "../../plugins/contracts/code-host.ts";
import { STUCK_AFTER_MS, ciDetail, ciLine, judgeArtifact, judgeJob, judgeWholeRun } from "./ci-run-judge.ts";
import type { CiRunWait } from "./index.types.ts";

const WAIT: CiRunWait = { kind: "ciRun", repository: "owner/repo", runId: 9 };
const NOW = Date.UTC(2026, 11, 22, 14, 0, 0);
const START = new Date(NOW - STUCK_AFTER_MS * 2).toISOString();
const job = (name: string, status: CiJob["status"], conclusion: string | null = null): CiJob => ({ name, status, conclusion, completedAt: null, queuedAt: START });
const NOBODY_TOLD = { now: NOW, told: () => false };
const run = (jobList: readonly CiJob[], over: Partial<CiRun> = {}): CiRun => ({ status: "queued", conclusion: null, url: "u", name: "ci", jobs: null, attempt: 2, startedAt: START, jobList, ...over });
const statusOf = (jobList: readonly CiJob[], over: Partial<CiRun> = {}) => judgeWholeRun(WAIT, run(jobList, over), NOBODY_TOLD).status;

const FAILED = job("a", "completed", "failure");

test("HEY-264: a run with a failed job and every other queued past the limit is stuck", () => {
  assert.equal(statusOf([FAILED, job("b", "queued")]), "failed");
  assert.equal(statusOf([job("a", "completed", "cancelled"), job("b", "queued")]), "failed");
  assert.equal(statusOf([job("a", "completed", "timed_out"), job("b", "queued")]), "failed");
});

test("HEY-264: a run is not stuck while anything could still move, or with nothing failed", () => {
  const recent = new Date(NOW - STUCK_AFTER_MS).toISOString();
  const cases = Object.entries({
    "a job in progress": [FAILED, job("b", "queued"), job("c", "in_progress")],
    "a job waiting on an approval": [FAILED, job("b", "waiting")],
    "no failed job": [job("a", "completed", "success"), job("b", "completed", "skipped"), job("c", "queued")],
    "a job queued for exactly the limit": [FAILED, { ...job("b", "queued"), queuedAt: recent }],
    "a job queued for an unknown time": [FAILED, { ...job("b", "queued"), queuedAt: null }],
    "no job left to run": [FAILED],
  });
  for (const [why, jobs] of cases) assert.equal(statusOf(jobs), "pending", why);
  assert.equal(statusOf([FAILED, job("b", "queued")], { attempt: undefined }), "pending");
});

test("HEY-264: a stuck run already told of this attempt is pending", () => {
  const queued = run([FAILED, job("b", "queued")]);
  assert.equal(judgeWholeRun(WAIT, queued, { now: NOW, told: (key) => key === "owner/repo#9@2" }).status, "pending");
});

const judgedOf = (jobs: CiJob[]): string => judgeJob(run(jobs), jobs, "b").status;

test("HEY-264: jobs of one name are over when all have completed, and failed when any failed", () => {
  assert.equal(judgedOf([job("b", "completed", "failure"), job("b", "in_progress")]), "pending");
  assert.equal(judgedOf([job("b", "completed", "failure"), job("b", "completed", "success")]), "failed");
  assert.equal(judgedOf([job("b", "completed", "skipped"), job("b", "completed", "neutral")]), "finished");
  assert.equal(judgedOf([job("a", "in_progress")]), "pending", "not listed yet");
});

test("HEY-264: a run that ends without the job names the jobs it has, ten and then a count", () => {
  const jobs = Array.from({ length: 12 }, (_, index) => job(`j${index}\nx`, "completed", "success"));
  const ended = run(jobs, { status: "completed", conclusion: "success" });
  const judged = judgeJob(ended, jobs, "typo");
  assert.equal(judged.status, "failed");
  assert.equal(ciLine("job typo", { run: ended, ...judged }), "job typo: the run concluded success and has no job of that name; its jobs are j0 x, j1 x, j2 x, j3 x, j4 x, j5 x, j6 x, j7 x, j8 x, j9 x and 2 more: u");
});

test("HEY-264: an artifact counts from the attempt's start, unless it has expired", () => {
  const at = (ms: number) => ({ createdAt: new Date(Date.parse(START) + ms).toISOString(), expired: false });
  const ended = run([], { status: "completed", conclusion: "success" });
  const lineOf = (artifacts: ReturnType<typeof at>[]) => {
    const judged = judgeArtifact(ended, START, artifacts);
    return ciLine("artifact k", { run: ended, ...judged });
  };
  assert.equal(judgeArtifact(run([]), START, [at(0)]).status, "finished");
  assert.equal(judgeArtifact(run([]), START, [at(-1000)]).status, "pending");
  assert.match(lineOf([at(-1000)]), /without it; an artifact of that name exists from an older attempt: u$/);
  assert.match(lineOf([{ ...at(1000), expired: true }]), /without it; an artifact of that name has expired: u$/);
  assert.match(lineOf([]), /concluded success without it: u$/);
});

const detailOf = (jobs: CiJob[]): string => {
  const judged = judgeJob(run(jobs), jobs, "b");
  return ciDetail({ run: run(jobs), ...judged });
};

test("HEY-264: the card says a pending job's own state", () => {
  assert.equal(detailOf([]), "not listed yet; run queued");
  assert.equal(detailOf([job("b", "queued")]), "queued; run queued");
  assert.equal(detailOf([job("b", "waiting")]), "waiting; run queued");
  assert.equal(detailOf([job("b", "in_progress")]), "running; run queued");
});
