// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a stub that answers from a table of runs and records each call: no network, and no run is touched
import { test } from "node:test";
import assert from "node:assert/strict";
import { CI_RUN_FIELDS, readCiRun, readCiRunAsync, readRunArtifactsAsync } from "./ci-run.ts";
import { GhFailure } from "../gh.ts";
import type { Gh } from "../index.types.ts";
import type { TextOf } from "./ci-run.types.ts";

const REPOSITORY = "a11ign/agent-org";
const URL = "https://github.com/a11ign/agent-org/actions/runs/42";

/** The shape `gh run view --json` prints, without the attempt: a run with three jobs, two of them completed. */
const RUNNING = { status: "in_progress", conclusion: "", url: URL, name: "ci", jobs: [{ name: "lint", status: "completed", conclusion: "success" }, { name: "types", status: "completed", conclusion: "success" }, { name: "suite", status: "in_progress", conclusion: "" }] };

const answering = (answer: unknown): Gh => () => JSON.stringify(answer);

test("A11-245: a run still going is read with its status, no conclusion and the jobs done of all", () => {
  assert.deepEqual(readCiRun(REPOSITORY, 42, answering(RUNNING)), {
    status: "in_progress", conclusion: null, url: URL, name: "ci", jobs: { done: 2, total: 3 },
    jobList: [{ name: "lint", status: "completed", conclusion: "success", queuedAt: null, completedAt: null }, { name: "types", status: "completed", conclusion: "success", queuedAt: null, completedAt: null }, { name: "suite", status: "in_progress", conclusion: null, queuedAt: null, completedAt: null }],
  });
});

test("A11-245: a finished run is read with its conclusion, whatever the conclusion is", () => {
  for (const conclusion of ["success", "failure", "cancelled", "skipped", "neutral", "timed_out"]) {
    assert.deepEqual(readCiRun(REPOSITORY, 42, answering({ ...RUNNING, status: "completed", conclusion, jobs: [] })), { status: "completed", conclusion, url: URL, name: "ci", jobs: null, jobList: [] }, conclusion);
  }
});

test("A11-245: the run is asked of its own repository by id, for the fields the reader needs and nothing else", () => {
  const calls: string[][] = [];
  readCiRun(REPOSITORY, 42, (arguments_) => { calls.push(arguments_); return JSON.stringify(RUNNING); });
  assert.deepEqual(calls, [["run", "view", "42", "--repo", REPOSITORY, "--json", CI_RUN_FIELDS]]);
  assert.equal(CI_RUN_FIELDS, "status,conclusion,url,name,jobs,attempt,startedAt,headSha");
});

test("A11-245: a run held for approval or a runner is queued, not unreadable", () => {
  for (const status of ["requested", "waiting", "pending"]) assert.equal(readCiRun(REPOSITORY, 42, answering({ ...RUNNING, status }))?.status, "queued", status);
});

/**
 * A `gh` that GitHub refuses: the run is not found.
 * @param arguments_ the `gh` argv
 */
const refusing: Gh = (arguments_) => { throw new GhFailure(arguments_, { status: 1, stdout: "", stderr: "gh: Could not resolve to a Run with the databaseId of 42 (HTTP 404)\n" }); };

test("A11-245: a run GitHub refuses, or answers in a shape this cannot read, is null and never a verdict", () => {
  assert.equal(readCiRun(REPOSITORY, 42, refusing), null);
  assert.equal(readCiRun(REPOSITORY, 42, () => "not json"), null);
  assert.equal(readCiRun(REPOSITORY, 42, answering({ ...RUNNING, status: "stalled" })), null, "a status this does not know");
  assert.equal(readCiRun(REPOSITORY, 42, answering({ ...RUNNING, url: undefined })), null);
  assert.equal(readCiRun(REPOSITORY, 42, answering({ ...RUNNING, status: "completed", conclusion: "" })), null, "a completed run that says nothing of how it ended");
  assert.equal(readCiRun(REPOSITORY, 42, answering({ ...RUNNING, conclusion: "success" })), null, "a conclusion on a run that has not completed");
  assert.equal(readCiRun(REPOSITORY, 42, answering(null)), null);
});

test("A11-245: a run that lists no jobs yet has no job count", () => {
  assert.equal(readCiRun(REPOSITORY, 42, answering({ ...RUNNING, jobs: [] }))?.jobs, null);
  assert.equal(readCiRun(REPOSITORY, 42, answering({ ...RUNNING, jobs: undefined }))?.jobs, null);
});

/** What `gh run view 40177156793 --repo a11ign/agent-org --json status,conclusion,url,name,jobs` printed on 2026-10-25 (jobs cut to the fields read), pinned so the reader is held to GitHub's own shape and not only to the one it was written from. */
const REAL_ANSWER = {
  conclusion: "skipped", name: "auto-arm", status: "completed", url: "https://github.com/a11ign/agent-org/actions/runs/40177156793",
  jobs: ["relay", "arm", "outside-stalled", "outside-sweep", "arm-approved"].map((name) => ({ name, status: "completed", conclusion: "skipped" })),
};

test("A11-245: the answer GitHub gave for a real run is read", () => {
  assert.deepEqual(readCiRun("a11ign/agent-org", 40177156793, answering(REAL_ANSWER)), {
    status: "completed", conclusion: "skipped", url: REAL_ANSWER.url, name: "auto-arm", jobs: { done: 5, total: 5 },
    jobList: REAL_ANSWER.jobs.map(({ name }) => ({ name, status: "completed", conclusion: "skipped", queuedAt: null, completedAt: null })),
  });
});

/** Trimmed from what `gh run view 51062588657 --repo a11ign/announcement-emulator` and its artifact listing answered on 2026-12-22 (HEY-264); the queued job's status is as it stood at 13:55. */
const INCIDENT = {
  status: "queued", conclusion: "", url: URL, name: "middleware-spike", attempt: 3, startedAt: "2026-12-22T13:27:07Z",
  jobs: [
    { name: "mode", status: "completed", conclusion: "success", startedAt: "2026-12-22T12:54:22Z" },
    { name: "demo (darwin-arm64)", status: "queued", conclusion: "", startedAt: "2026-12-22T13:39:36Z" },
    { name: "held", status: "pending", conclusion: "", startedAt: "0001-01-01T00:00:00Z" },
  ],
};

test("HEY-264: the run's attempt, its start and each job's state and queue time are read", () => {
  const read = readCiRun("a11ign/announcement-emulator", 51062588657, answering(INCIDENT));
  assert.deepEqual([read?.attempt, read?.startedAt], [3, "2026-12-22T13:27:07Z"]);
  assert.deepEqual(read?.jobList, [
    { name: "mode", status: "completed", conclusion: "success", queuedAt: "2026-12-22T12:54:22Z", completedAt: null },
    { name: "demo (darwin-arm64)", status: "queued", conclusion: null, queuedAt: "2026-12-22T13:39:36Z", completedAt: null },
    { name: "held", status: "waiting", conclusion: null, queuedAt: null, completedAt: null },
  ]);
});

test("HEY-264: the artifacts of a name are asked of the run, and read with their time and expiry", async () => {
  const calls: string[][] = [];
  const answer = { total_count: 1, artifacts: [{ id: 17550584978, name: "keep darwin", expired: false, created_at: "2026-12-22T13:42:39Z" }] };
  const read = await readRunArtifactsAsync({ repository: REPOSITORY, runId: 42, name: "keep darwin" }, async (arguments_) => { calls.push(arguments_); return JSON.stringify(answer); });
  assert.deepEqual(read, [{ createdAt: "2026-12-22T13:42:39Z", expired: false }]);
  assert.deepEqual(calls, [["api", `repos/${REPOSITORY}/actions/runs/42/artifacts?name=keep%20darwin&per_page=100`]]);
});

/** The artifacts of run 42 that `text` answers the listing with, as {@link readRunArtifactsAsync} reads them. */
const readArtifactsOf = (text: TextOf) => readRunArtifactsAsync({ repository: REPOSITORY, runId: 42, name: "k" }, async () => text());

test("HEY-264: artifacts GitHub refuses, cuts short or answers in another shape are null, never none", async () => {
  assert.equal(await readArtifactsOf(() => { throw new Error("HTTP 404"); }), null);
  assert.equal(await readArtifactsOf(() => "not json"), null);
  assert.equal(await readArtifactsOf(() => JSON.stringify({ total_count: 101, artifacts: [] })), null);
  assert.equal(await readArtifactsOf(() => JSON.stringify({ total_count: 1, artifacts: [{ expired: false }] })), null);
  assert.deepEqual(await readArtifactsOf(() => JSON.stringify({ total_count: 0, artifacts: [] })), []);
});

test("HEY-369: a job's end and the names of its failed steps are read, and a job that lists no steps says none", () => {
  const jobs = [
    { name: "suite (1)", status: "completed", conclusion: "failure", completedAt: "2026-12-24T20:34:03Z", steps: [{ name: "Install", conclusion: "success" }, { name: "The declared Closes matches", conclusion: "failure" }] },
    { name: "suite (2)", status: "in_progress", conclusion: "", completedAt: "0001-01-01T00:00:00Z" },
  ];
  const [done, going] = readCiRun(REPOSITORY, 42, answering({ ...RUNNING, jobs }))?.jobList ?? [];
  assert.deepEqual([done?.completedAt, done?.failedSteps], ["2026-12-24T20:34:03Z", ["The declared Closes matches"]]);
  assert.deepEqual([going?.completedAt, going?.failedSteps], [null, undefined]);
});

/** Job 159892410254 of a11ign/announcement-emulator run 51566187083 as GitHub answered for it on 2026-12-25, cut to the fields read, and its annotations. */
const EMULATOR = "a11ign/announcement-emulator";
const EMULATOR_RUN = 51566187083;
const UNTAKEN = { databaseId: 159892410254, name: "demo", status: "completed", conclusion: "cancelled", completedAt: "2026-12-25T04:00:00Z", steps: [], url: `https://github.com/${EMULATOR}/actions/runs/${EMULATOR_RUN}/job/159892410254` };
const ANNOTATIONS = [{ annotation_level: "notice", message: "macOS runners are under load" }, { annotation_level: "failure", message: "The job was not acquired by Runner of type hosted even after multiple attempts" }];
const LISTED = { jobs: [{ id: 159892410254, created_at: "2026-12-25T03:40:00Z", labels: ["macos-latest"] }] };
const ENDED_RUN = { status: "completed", conclusion: "cancelled", url: URL, name: "ci", attempt: 9, headSha: "abc", jobs: [UNTAKEN] };

/** A `gh` that answers the run with `jobs`, its job list, and the `annotations` (refused when they are null), and keeps what it was asked. */
function emulator(jobs: readonly object[] = [UNTAKEN], annotations: unknown = ANNOTATIONS) {
  const calls: string[] = [];
  const gh = async (arguments_: string[]): Promise<string> => {
    calls.push(arguments_.join(" "));
    if (arguments_[0] === "run") return JSON.stringify({ ...ENDED_RUN, jobs });
    if (!arguments_[1].endsWith("/annotations")) return JSON.stringify(LISTED);
    if (annotations === null) throw new Error("HTTP 403");
    return JSON.stringify(annotations);
  };
  return { calls, read: (repository: string, runId: number) => readCiRunAsync(repository, runId, gh) };
}

test("HEY-394: a job with no step and the not-acquired annotation is unacquired, with when it was created, its labels and its address", async () => {
  const { read, calls } = emulator();
  const run = await read(EMULATOR, EMULATOR_RUN);
  assert.equal(run?.headSha, "abc");
  assert.deepEqual(run?.jobList, [{ name: "demo", status: "completed", conclusion: "cancelled", queuedAt: null, completedAt: UNTAKEN.completedAt, failedSteps: [], detailsUrl: UNTAKEN.url, notAcquired: true, createdAt: "2026-12-25T03:40:00Z", labels: ["macos-latest"] }]);
  await read(EMULATOR, EMULATOR_RUN);
  assert.equal(calls.filter((call) => call.startsWith("api ")).length, 2, "an ended job's annotations, and its attempt's job list, are read once");
});

test("HEY-394: a job any step of which ran is not one, whatever its annotations, and they are not read", async () => {
  const { read, calls } = emulator([{ ...UNTAKEN, steps: [{ name: "set up", conclusion: "cancelled" }] }]);
  const run = await read(EMULATOR, EMULATOR_RUN);
  assert.equal(run?.jobList?.[0].notAcquired, false);
  assert.equal(calls.length, 1);
});

test("HEY-394: a job cancelled by hand before a step ran is not one", async () => {
  const { read } = emulator([UNTAKEN], [{ message: "The operation was canceled." }]);
  const run = await read(EMULATOR, EMULATOR_RUN);
  assert.equal(run?.jobList?.[0].notAcquired, false);
});

test("HEY-394: annotations that cannot be read leave the fact absent", async () => {
  const { read } = emulator([UNTAKEN], null);
  const run = await read(EMULATOR, EMULATOR_RUN);
  const job = run?.jobList?.[0];
  assert.equal(job !== undefined && "notAcquired" in job, false);
});

test("HEY-394: a run with no such job makes no extra call", async () => {
  const { read, calls } = emulator([{ ...UNTAKEN, conclusion: "success", steps: [] }]);
  await read(EMULATOR, EMULATOR_RUN);
  assert.equal(calls.length, 1);
});
