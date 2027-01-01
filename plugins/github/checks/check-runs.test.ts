import assert from "node:assert/strict";
import { test } from "node:test";

import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { rerunFailedJobsOf } from "../../../src/ticket-port/ci-reads.ts";
import { GhFailureError } from "../gh.ts";
import { create } from "../index.ts";
import { rerunRuns, runsInProgressAsync } from "../workflow-runs/rerun-runs.ts";
import { jobOfDetails, readCheckLog, readCheckLogAsync, rerunFailedChecks, rerunFailedChecksAsync } from "./check-runs.ts";
import type { ListedRun, RecordedCommand } from "./check-runs.types.ts";

const JOB = "https://github.com/a11ign/agent-org/actions/runs/38391781529/job/112233";
const OTHER_JOB_SAME_RUN = "https://github.com/a11ign/agent-org/actions/runs/38391781529/job/112244";
const OTHER_RUN = "https://github.com/a11ign/other/actions/runs/7/job/8";
const failure = (arguments_: string[]) => new GhFailureError(arguments_, { status: 1, stdout: "", stderr: "gh: HTTP 403\n" });

test("A11-154: an Actions job's page names its repository, run and job, and any other address names none", () => {
  assert.deepEqual(jobOfDetails(JOB), { repo: "a11ign/agent-org", runId: 38_391_781_529, jobId: 112_233 });
  for (const other of ["https://github.com/a11ign/agent-org/runs/112233", "https://ci.example/job/1", "https://github.com/a11ign/agent-org/pull/1"]) assert.equal(jobOfDetails(other), null, other);
});

test("the log of the job an address names is read with the escape codes allowed, which gh exits 1 on otherwise", () => {
  const calls: string[][] = [];
  assert.equal(readCheckLog(JOB, (arguments_) => { calls.push(arguments_); return "the log"; }, () => undefined), "the log");
  assert.deepEqual(calls, [["api", "repos/a11ign/agent-org/actions/jobs/112233/logs", "--allow-escape-sequences"]]);
});

test("an address that names no job is not read at all, and a log GitHub refuses is null with the reason logged", () => {
  const calls: string[][] = [];
  const logged: string[] = [];
  assert.equal(readCheckLog("https://github.com/a11ign/agent-org/pull/1", (arguments_) => { calls.push(arguments_); return "x"; }, (line) => { logged.push(line); }), null);
  assert.deepEqual([calls, logged], [[], []], "a commit status's address makes no call and says nothing");
  assert.equal(readCheckLog(JOB, (arguments_) => { throw failure(arguments_); }, (line) => { logged.push(line); }), null);
  assert.equal(logged.length, 1);
  const escapedJob = JOB.replaceAll(/[/.]/g, String.raw`\$&`);
  assert.match(logged[0], new RegExp(`${escapedJob} could not be read: Command failed: gh api repos/a11ign/agent-org/actions/jobs/112233/logs --allow-escape-sequences gh: HTTP 403$`), "the command and GitHub's reason, as the pool logged them");
});

/** The outside client's refusal, as a plugin tells it: by its name. */
class ServiceUnavailableError extends Error {
  override name = "ServiceUnavailableError";
}

test("HEY-692: a log read held off by a limit, whose words quote a 403, is a read with no answer and not a refusal", async () => {
  const held = new ServiceUnavailableError('GitHub is unavailable: its REST limit is reached: gh api was refused (HTTP 403, "API rate limit exceeded")');
  const told: string[] = [];
  const log = await readCheckLogAsync("https://github.com/o/r/actions/runs/1/job/2", async () => { throw held; }, { log: () => {}, onNoAnswer: (why) => { told.push(why); } });
  assert.deepEqual([log, told], [null, [held.message]]);
});

test("the failed jobs of each run are rerun once however many of its jobs are named, and an address that names no run is left out", () => {
  const calls: string[][] = [];
  assert.equal(rerunFailedChecks([JOB, OTHER_JOB_SAME_RUN, OTHER_RUN, "https://github.com/a11ign/agent-org/pull/1"], (arguments_) => { calls.push(arguments_); return ""; }), null);
  assert.deepEqual(calls.filter(([command]) => command === "run"), [["run", "rerun", "38391781529", "--failed", "-R", "a11ign/agent-org"], ["run", "rerun", "7", "--failed", "-R", "a11ign/other"]]);
  assert.equal(rerunFailedChecks([], () => { throw new Error("no call is made for no checks"); }), null);
});

test("a rerun GitHub refuses answers the first line of why, and the runs after it are not tried", () => {
  const calls: string[][] = [];
  const refused = rerunFailedChecks([JOB, OTHER_RUN], (arguments_) => {
    if (arguments_[0] !== "run") return "failure\n";
    calls.push(arguments_);
    throw failure(arguments_);
  });
  assert.equal(refused, "Command failed: gh run rerun 38391781529 --failed -R a11ign/agent-org");
  assert.equal(calls.length, 1);
});

test("the code host the plugin makes runs both through its one gh, as the process's own account", async () => {
  const calls: RecordedCommand[] = [];
  const host = create({}, fakePluginDependencies({ execAsync: async (file, arguments_, options) => { calls.push({ file, args: arguments_, env: options?.env }); return { status: 0, stdout: "log text", stderr: "" }; } }));
  assert.equal(await host.readCheckLog(JOB), "log text");
  assert.equal(await host.rerunFailedChecks([JOB]), null);
  assert.deepEqual(calls.map(({ file, args }) => [file, ...args]), [
    ["gh", "api", "repos/a11ign/agent-org/actions/jobs/112233/logs", "--allow-escape-sequences"],
    ["gh", "api", "-H", "Cache-Control: no-cache", "repos/a11ign/agent-org/actions/runs/38391781529", "--jq", ".conclusion"],
    ["gh", "run", "rerun", "38391781529", "--failed", "-R", "a11ign/agent-org"],
  ]);
});

test("the plugin's rerun is one spelling with core's `rerunFailedJobsOf`, which wake still calls until step 7 moves it, so the two cannot drift", () => {
  const core: string[][] = [];
  rerunFailedJobsOf("a11ign/agent-org", 38_391_781_529, (arguments_) => { core.push(arguments_); return ""; });
  const plugin: string[][] = [];
  rerunFailedChecks([JOB], (arguments_) => { plugin.push(arguments_); return ""; });
  assert.equal(core.length, 2, "POSITIVE CONTROL: core's helper made its read and its write");
  assert.deepEqual(plugin, core);
});

test("HEY-680: a run that concluded cancelled is rerun whole by every rerun of failed checks, and a failed one with --failed", async () => {
  await assertRerunsWith("cancelled", "run rerun 38391781529 -R a11ign/agent-org");
  await assertRerunsWith("failure", "run rerun 38391781529 --failed -R a11ign/agent-org");
});

/** Holds all three reruns of failed checks, over a run that concluded `conclusion`, to the one `command`. */
async function assertRerunsWith(conclusion: string, command: string): Promise<void> {
  const held = concluded(conclusion);
  assert.equal(rerunFailedChecks([JOB], held.gh), null);
  const awaited = concluded(conclusion);
  assert.equal(await rerunFailedChecksAsync([JOB], async (arguments_) => awaited.gh(arguments_)), null);
  const core = concluded(conclusion);
  rerunFailedJobsOf("a11ign/agent-org", 38_391_781_529, core.gh);
  assert.deepEqual([held.reruns, awaited.reruns, core.reruns], [[command], [command], [command]], conclusion);
}

/** A `gh` that answers every run's conclusion with `conclusion` and records the reruns asked. */
function concluded(conclusion: string) {
  const reruns: string[] = [];
  const gh = (arguments_: string[]): string => {
    if (arguments_[0] !== "run") return `${conclusion}\n`;
    reruns.push(arguments_.join(" "));
    return "";
  };
  return { reruns, gh };
}

test("HEY-680: a run whose conclusion cannot be read is not rerun, and the refusal is answered", () => {
  const calls: string[][] = [];
  const refused = rerunFailedChecks([JOB], (arguments_) => { calls.push(arguments_); throw failure(arguments_); });
  assert.match(refused ?? "", /actions\/runs\/38391781529/);
  assert.equal(calls.length, 1);
});

test("A11-342: rerunRuns reruns the whole run each address names, once, with no --failed, and answers why GitHub refused", () => {
  const calls: string[][] = [];
  assert.equal(rerunRuns([JOB, OTHER_JOB_SAME_RUN, OTHER_RUN, "https://github.com/a11ign/agent-org/pull/1"], (arguments_) => { calls.push(arguments_); return ""; }), null);
  assert.deepEqual(calls.map((arguments_) => arguments_.join(" ")), ["run rerun 38391781529 -R a11ign/agent-org", "run rerun 7 -R a11ign/other"], "each run once, whole, and an address that names no run is left out");
  assert.equal(rerunRuns([], () => { throw new Error("no call is made for no runs"); }), null);
  assert.equal(rerunRuns([JOB], () => { throw new Error("run 38391781529 cannot be rerun\nmore"); }), "run 38391781529 cannot be rerun");
});

/**
 * The list GitHub gives of the runs at a head, as the `--jq` of `runsInProgressAsync` shapes it.
 * @param runs the runs at the head, each with its id, workflow and status
 */
const listOf = (...runs: ListedRun[]): string => JSON.stringify(runs);

test("A11-403: runsInProgress lists the runs at the head, and a run of the cancelled run's workflow that has not completed makes it busy, a queued one with no job yet included", async () => {
  const asked: string[][] = [];
  const over = (list: string) => async (arguments_: string[]) => { asked.push(arguments_); return list; };
  for (const status of ["queued", "in_progress", "waiting", "pending", "requested"]) {
    const runs = listOf({ id: 38_391_781_529, workflow_id: 11, status: "completed" }, { id: 41_399_933_489, workflow_id: 11, status });
    assert.equal(await runsInProgressAsync([JOB], "2f3f57e1", over(runs)), true, status);
  }
  assert.deepEqual(asked[0], ["api", "-H", "Cache-Control: no-cache", "repos/a11ign/agent-org/actions/runs?head_sha=2f3f57e1&per_page=100", "--jq", "[.workflow_runs[] | {id, workflow_id, status}]"], "one read of the repository's runs at the head");
  const bothCompleted = listOf({ id: 38_391_781_529, workflow_id: 11, status: "completed" }, { id: 41_399_933_489, workflow_id: 11, status: "completed" });
  assert.equal(await runsInProgressAsync([JOB], "2f3f57e1", over(bothCompleted)), false, "every run completed");
});

const overList = (list: string) => async () => list;

test("A11-403: a run of another workflow at the head holds nothing, and the cancelled run itself, rerun and queued, is a run that has not completed", async () => {
  const otherWorkflow = listOf({ id: 38_391_781_529, workflow_id: 11, status: "completed" }, { id: 5, workflow_id: 12, status: "in_progress" });
  assert.equal(await runsInProgressAsync([JOB], "h", overList(otherWorkflow)), false, "another workflow");
  const queued = listOf({ id: 38_391_781_529, workflow_id: 11, status: "queued" });
  assert.equal(await runsInProgressAsync([JOB], "h", overList(queued)), true, "the run itself, queued after a rerun");
});

test("A11-403: the runs of each repository an address names are listed once, and the answer is busy when any of them is", async () => {
  const asked: string[] = [];
  const answer = async (arguments_: string[]) => {
    asked.push(arguments_[3]);
    const run = arguments_[3].includes("a11ign/other") ? { id: 7, workflow_id: 3, status: "in_progress" } : { id: 38_391_781_529, workflow_id: 11, status: "completed" };
    return listOf(run);
  };
  assert.equal(await runsInProgressAsync([JOB, OTHER_JOB_SAME_RUN, OTHER_RUN], "h", answer), true);
  assert.deepEqual(asked, ["repos/a11ign/agent-org/actions/runs?head_sha=h&per_page=100", "repos/a11ign/other/actions/runs?head_sha=h&per_page=100"]);
});

test("A11-403: a list that cannot be read, is not a list of runs, or does not hold the cancelled run is null, never false, and an address that names no run asks nothing and is null too", async () => {
  assert.equal(await runsInProgressAsync([JOB], "h", async () => { throw new Error("HTTP 502"); }), null, "a refused read");
  assert.equal(await runsInProgressAsync([JOB], "h", async () => "not json"), null, "not JSON");
  assert.equal(await runsInProgressAsync([JOB], "h", async () => JSON.stringify({ workflow_runs: [] })), null, "not a list of runs");
  assert.equal(await runsInProgressAsync([JOB], "h", async () => listOf({ id: 99, workflow_id: 11, status: "completed" })), null, "the cancelled run is not listed: its workflow is unknown");
  assert.equal(await runsInProgressAsync(["https://github.com/a11ign/agent-org/pull/1"], "h", async () => { throw new Error("no call is made for no runs"); }), null, "no run to ask about: nothing is known of the head");
});
