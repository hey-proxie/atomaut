/**
 * HEY-545: the jobs of a merge group GitHub could not start, told from their steps, over a fake `gh`. `recorded-52299569802.json` is merge queue run 52299569802's jobs answer and `suite (3)`'s annotations, as GitHub gave them.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { present } from "../../../src/lib/present.ts";
import { readQueueFailure, readQueueFailureAsync } from "./merge-queue/queue-failure.ts";
import type { Annotations, Answers } from "./unstarted-jobs.test.types.ts";

const RECORDED = JSON.parse(readFileSync(new URL("recorded-52299569802.json", import.meta.url), "utf8"));
const PULL = "https://github.com/hey-proxie/atomaut/pull/3070";
const GROUP: string = RECORDED.run.head_sha;
const RUN = RECORDED.run.id;
const SUITE = 161_742_794_100;
const CAUSE = "Failed to download archive 'https://codeload.github.com/actions/setup-node/tar.gz/8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce' after 3 attempts.";

const step = (name: string, conclusion: string | null, status = "completed") => ({ name, conclusion, status });
const job = (id: number, over: Record<string, unknown> = {}) => ({ id, name: `job ${id}`, conclusion: "failure", steps: [step("Set up job", "failure"), step("Test", "skipped")], ...over });
const listed = (...jobs: unknown[]) => ({ [RUN]: { total_count: jobs.length, jobs } });
const failureLevel = (message: string) => [{ annotation_level: "failure", message }];
const read = async (answers: Answers) => {
  const failure = await readQueueFailureAsync(PULL, GROUP, fakeGh(answers).gh);
  return present(failure, "the queue failure read from the answers").jobs;
};
const marks = async (answers: Answers) => {
  const jobs = await read(answers);
  return jobs.map(({ name, unstarted }) => [name, unstarted]);
};

/** A `gh` that answers the group's `runs`, each run's `jobs` and each job's `annotations`, and keeps what it was asked. */
function fakeGh({ runs = [RECORDED.run], jobs = { [RUN]: RECORDED.jobs }, annotations = RECORDED.annotations }: Answers = {}) {
  const asked: string[] = [];
  const answer = (arguments_: string[]): string => {
    const path = arguments_[1];
    asked.push(path);
    if (path.includes("event=merge_group")) return JSON.stringify({ workflow_runs: runs });
    const annotated = /check-runs\/(\d+)\/annotations/.exec(path)?.[1];
    if (annotated !== undefined) return annotationsAnswer(annotations, annotated);
    return JSON.stringify(jobs[Number(/runs\/(\d+)\/jobs/.exec(path)?.[1])]);
  };
  return { asked, sync: answer, gh: async (arguments_: string[]) => answer(arguments_) };
}

/** The answer for the job `id` of `annotations`, which fails for a job it does not name. */
function annotationsAnswer(annotations: Annotations, id: string): string {
  const found = annotations[id];
  if (found === undefined) throw new Error("HTTP 502");
  return JSON.stringify(found);
}

test("HEY-545: run 52299569802's suite (3) never started, with GitHub's words, and its gate ran a step of its own", async () => {
  const fake = fakeGh();
  const failure = await readQueueFailureAsync(PULL, GROUP, fake.gh);
  assert.deepEqual(present(failure, "the queue failure read from the answers").jobs.map(({ name, unstarted }) => [name, unstarted]), [["suite (3)", { cause: CAUSE }], ["gate", undefined]]);
  assert.deepEqual(fake.asked.filter((path) => path.includes("annotations")), [`repos/hey-proxie/atomaut/check-runs/${SUITE}/annotations`], "one call, for the job with no step of its own, and no log");
});

test("HEY-545: the synchronous read marks the same job, and reads no annotation", () => {
  const fake = fakeGh();
  const failure = readQueueFailure(PULL, GROUP, fake.sync);
  assert.deepEqual(present(failure, "the queue failure read from the answers").jobs.map(({ name, unstarted }) => [name, unstarted]), [["suite (3)", { cause: null }], ["gate", undefined]]);
  assert.equal(fake.asked.some((path) => path.includes("annotations")), false);
});

test("HEY-545: a failed Set up job, a runner lost during set-up and an unacquired job with no steps are each a job GitHub could not start", async () => {
  const lost = job(2, { steps: [step("Set up job", null, "in_progress"), step("Test", null, "pending"), step("Complete job", null, "pending")] });
  const unacquired = job(3, { conclusion: "cancelled", steps: [] });
  const sibling = job(4, { conclusion: "cancelled", steps: [] });
  const found = await marks({
    jobs: listed(job(1), lost, unacquired, sibling, job(5, { steps: [] })),
    annotations: { 1: failureLevel("an action\n  could not be downloaded"), 2: failureLevel("The hosted runner lost communication with the server."), 3: failureLevel("The job was not acquired by Runner of type hosted even after multiple attempts"), 4: failureLevel("The operation was canceled."), 5: [] },
  });
  assert.deepEqual(found, [
    ["job 1", { cause: "an action could not be downloaded" }],
    ["job 2", { cause: "The hosted runner lost communication with the server." }],
    ["job 5", { cause: null }],
    ["job 3", { cause: "The job was not acquired by Runner of type hosted even after multiple attempts" }],
  ], "a job a matrix cancelled is not a failed one");
  const [added] = await read({ jobs: listed(unacquired), annotations: { 3: failureLevel("The job was not acquired by Runner of type hosted") } });
  assert.deepEqual([added.step, added.detailsUrl], [null, `https://github.com/hey-proxie/atomaut/actions/runs/${RUN}/job/3`]);
});

test("HEY-545: a job in which a step of its own ran, or whose steps are not listed, is not one", async () => {
  const failed = job(1, { steps: [step("Set up job", "success"), step("Test", "failure")] });
  const running = job(2, { steps: [step("Set up job", "success"), step("Test", null, "in_progress")] });
  const unlisted = job(3, { steps: undefined });
  const cancelled = job(4, { conclusion: "cancelled", steps: [step("Set up job", "cancelled")] });
  assert.deepEqual(await marks({ jobs: listed(failed, running, unlisted, cancelled), annotations: {} }), [["job 1", undefined], ["job 2", undefined], ["job 3", undefined]]);
});

test("HEY-545: annotations that cannot be read, that are no list, or that hold no failure still give the case, without a cause", async () => {
  const found = await marks({ jobs: listed(job(1), job(2), job(3)), annotations: { 2: { message: "Not Found" }, 3: [{ annotation_level: "warning", message: "Back off 13 seconds before retry." }] } });
  assert.deepEqual(found, [["job 1", { cause: null }], ["job 2", { cause: null }], ["job 3", { cause: null }]]);
});

test("HEY-545: a long cause is cut at 160 characters", async () => {
  const [found] = await read({ jobs: listed(job(1)), annotations: { 1: failureLevel("x".repeat(400)) } });
  assert.equal(present(found.unstarted, "the unstarted job of the first read").cause, `${"x".repeat(159)}…`);
  const [whole] = await read({ jobs: listed(job(1)), annotations: { 1: failureLevel("y".repeat(160)) } });
  assert.equal(present(whole.unstarted, "the unstarted job of the whole read").cause, "y".repeat(160));
});

test("HEY-545: when one run's job list is cut short, no job of any run is said to be unstarted", async () => {
  const other = { ...RECORDED.run, id: RUN + 1 };
  const answers = { runs: [RECORDED.run, other], jobs: { [RUN]: { total_count: 1, jobs: [job(1)] }, [RUN + 1]: { total_count: 101, jobs: [job(2)] } }, annotations: { 1: [], 2: [] } };
  assert.deepEqual(await marks(answers), [["job 1", undefined], ["job 2", undefined]]);
  const queueFailure = present(readQueueFailure(PULL, GROUP, fakeGh(answers).sync), "the queue failure read by the sync client");
  assert.deepEqual(queueFailure.jobs.map(({ unstarted }) => unstarted), [undefined, undefined]);
});

test("HEY-545: GitHub's closing step is not one of ours, and only a cancelled job with no step is an unacquired one", async () => {
  const closed = job(1, { steps: [step("Set up job", "failure"), step("Complete job", "success")] });
  const passed = job(2, { conclusion: "success", steps: [] });
  const started = job(3, { conclusion: "cancelled", steps: [step("Set up job", "cancelled")] });
  const notTaken = failureLevel("The job was not acquired by Runner of type hosted");
  assert.deepEqual(await marks({ jobs: listed(closed, passed, started), annotations: { 1: [], 2: notTaken, 3: notTaken } }), [["job 1", { cause: null }]]);
});
