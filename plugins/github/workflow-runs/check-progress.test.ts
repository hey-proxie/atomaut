import assert from "node:assert/strict";
import { test } from "node:test";

import { readCheckProgress } from "./check-progress.ts";

const JOB = "https://github.com/hey-proxie/atomaut/actions/runs/52318731801/job/161807683451";
const PATH = "repos/hey-proxie/atomaut/actions/jobs/161807683451";

const completed = (name: string, second: number, conclusion = "success") => ({ name, conclusion, status: "completed", completed_at: `2026-12-28T14:48:${String(second).padStart(2, "0")}Z` });
const unfinished = (name: string, status: string) => ({ name, status, conclusion: null, completed_at: null });
const answering = (body: unknown) => async (arguments_: string[]): Promise<string> => {
  assert.deepEqual(arguments_, ["api", PATH]);
  return JSON.stringify(body);
};

test("HEY-548: a job's progress is when its newest step that was not skipped ended, and the step in progress", async () => {
  const steps = [completed("Set up job", 3), completed("Install", 14, "failure"), completed("Cache", 40, "skipped"), { ...completed("The host tests", 50), conclusion: null, status: "in_progress" }, unfinished("Post", "pending")];
  const progress = await readCheckProgress(JOB, answering({ steps }));
  assert.deepEqual(progress, { finishedAt: Date.parse("2026-12-28T14:48:14Z"), step: "The host tests" });
});

test("HEY-548: a job with no finished step and none in progress says so, which is an answer and not null", async () => {
  const queued = answering({ steps: [unfinished("Set up job", "queued")] });
  assert.deepEqual(await readCheckProgress(JOB, queued), { finishedAt: null, step: null });
});

test("HEY-548: an address that names no job, a refused read and an answer of another shape are null: could not ask", async () => {
  assert.equal(await readCheckProgress("https://ci.example/job/1", async () => assert.fail("no call is made for no job")), null);
  assert.equal(await readCheckProgress(JOB, async () => { throw new Error("HTTP 403"); }), null);
  assert.equal(await readCheckProgress(JOB, answering({ name: "ui" })), null);
  assert.equal(await readCheckProgress(JOB, async () => "not json"), null);
});
