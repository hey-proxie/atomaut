import assert from "node:assert/strict";
import { test } from "node:test";

import { readCheckProgress } from "./check-progress.ts";

const JOB = "https://github.com/hey-proxie/atomaut/actions/runs/52318731801/job/161807683451";
const PATH = "repos/hey-proxie/atomaut/actions/jobs/161807683451";

const step = (name: string, status: string, conclusion: string | null, second: number | null) => ({ name, status, conclusion, completed_at: second === null ? null : `2026-12-28T14:48:${String(second).padStart(2, "0")}Z` });
const answering = (body: unknown) => async (arguments_: string[]): Promise<string> => {
  assert.deepEqual(arguments_, ["api", PATH]);
  return JSON.stringify(body);
};

test("HEY-548: a job's progress is when its newest step that was not skipped ended, and the step in progress", async () => {
  const steps = [step("Set up job", "completed", "success", 3), step("Install", "completed", "failure", 14), step("Cache", "completed", "skipped", 40), step("The host tests", "in_progress", null, null), step("Post", "pending", null, null)];
  assert.deepEqual(await readCheckProgress(JOB, answering({ steps })), { finishedAt: Date.parse("2026-12-28T14:48:14Z"), step: "The host tests" });
});

test("HEY-548: a job with no finished step and none in progress says so, which is an answer and not null", async () => {
  assert.deepEqual(await readCheckProgress(JOB, answering({ steps: [step("Set up job", "queued", null, null)] })), { finishedAt: null, step: null });
});

test("HEY-548: an address that names no job, a refused read and an answer of another shape are null: could not ask", async () => {
  assert.equal(await readCheckProgress("https://ci.example/job/1", async () => assert.fail("no call is made for no job")), null);
  assert.equal(await readCheckProgress(JOB, async () => { throw new Error("HTTP 403"); }), null);
  assert.equal(await readCheckProgress(JOB, answering({ name: "ui" })), null);
  assert.equal(await readCheckProgress(JOB, async () => "not json"), null);
});
