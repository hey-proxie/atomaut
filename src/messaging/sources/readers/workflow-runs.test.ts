import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";

import { present } from "../../../lib/present.ts";
import { createLedger } from "../../ledger/ledger.ts";
import { createFakeProvider } from "../../providers/fake-provider.ts";
import { runWatch } from "../../watch/pass.ts";
import { HOST_SOURCES } from "../../watch/sources.ts";
import { ciPermissionEvents } from "../incidents/ci-permission.ts";
import { unreadGithub } from "../requests-fixture.ts";
import { annotationsPath, CI_RUNS, DOWN, failingGithub, fakeGithub, freshDirectory, healthy, iso, jobsPath, MINUTE, NOW, readersFor, REPO, TRUNK_RUNS,trunkRun } from "./readers-fixture.test.support.ts";
import type { RedMainCase } from "./workflow-runs.test.types.ts";
import { readCiRuns, readTrunkRuns } from "./workflow-runs.ts";

/** A failed `deploy` run, numbered `id`, last updated the given number of minutes before now. */
const failedRun = (id: number) => ({ ...trunkRun({ id, name: "deploy", conclusion: "failure", updated_at: iso(NOW - id * MINUTE) }) });

/**
 * The GitHub answers for a list of runs: the list, each run's jobs, and the annotations of the failed job.
 * @param runs the runs listed
 * @param message the annotation the failed job carries
 */
const routes = (runs: ReturnType<typeof trunkRun>[], message: string = "Error: Resource not accessible by integration") => ({
  [CI_RUNS]: { workflow_runs: runs },
  ...Object.fromEntries(runs.map((run) => [jobsPath(run.id), { jobs: [{ id: 5001, conclusion: "success" }, { id: 5002, conclusion: "failure" }] }])),
  [annotationsPath(5002)]: [{ message, annotation_level: "failure" }],
});

/**
 * How many permission incidents a failed run with one annotation raises.
 * @param message the annotation the failed job carries
 */
async function permissionEventsRaisedBy(message: string) {
  const answers = routes([failedRun(3)], message);
  const runs = await readCiRuns({ github: fakeGithub(answers), repo: REPO, stateDir: freshDirectory() });
  return ciPermissionEvents(runs, NOW).filter((event) => event.resolved === false).length;
}

describe("readCiRuns", () => {

  test("gives every completed run its annotations, read only for a FAILED run and only from its FAILED jobs", async () => {
    const github = fakeGithub(routes([failedRun(3), trunkRun({ id: 2, name: "auto-arm" })]));
    const runs = await readCiRuns({ github, repo: REPO, stateDir: freshDirectory() });
    assert.deepEqual(runs.map((run) => present(run.annotations, "the annotations of a run").map((note) => note.message)), [["Error: Resource not accessible by integration"], []]);
    assert.deepEqual(github.calls.map((path) => path.replace(/^repos\/example\/project\//, "")), [
      "actions/runs?status=completed&per_page=20", "actions/runs/3/jobs?per_page=100", "check-runs/5002/annotations?per_page=100",
    ]);
  });

  test("HEY-680: a run that ended at its first failure concludes `cancelled`, and its failed job's annotations are read", async () => {
    const ended = { ...failedRun(3), conclusion: "cancelled" };
    const runs = await readCiRuns({ github: fakeGithub(routes([ended])), repo: REPO, stateDir: freshDirectory() });
    assert.equal(present(runs[0].annotations, "the annotations of the ended run").length, 1);
  });

  test("through the source: a permission annotation is one incident:ci-permission event, and the same run with a different annotation is none", async () => {
    const cases: [string, number][] = [["Error: Resource not accessible by integration", 1], ["Error: process exited with code 1", 0]];
    for (const [message, expected] of cases) assert.equal(await permissionEventsRaisedBy(message), expected, message);
  });

  test("a completed run's annotations are read ONCE: the second pass costs the list and nothing else", async () => {
    const stateDirectory = freshDirectory();
    const first = fakeGithub(routes([failedRun(3)]));
    await readCiRuns({ github: first, repo: REPO, stateDir: stateDirectory });
    const second = fakeGithub(routes([failedRun(3)]));
    const runs = await readCiRuns({ github: second, repo: REPO, stateDir: stateDirectory });
    assert.equal(second.calls.length, 1);
    assert.equal(present(runs[0].annotations, "the annotations of the run").length, 1, "the kept annotations are still handed to the source");
  });

  test("a backlog of failed runs is read six at a time, and a run not yet read THROWS rather than reading as clean", async () => {
    const stateDirectory = freshDirectory();
    const failures = Array.from({ length: 8 }, (_, index) => failedRun(10 + index));
    const backlog = routes(failures);
    await assert.rejects(readCiRuns({ github: fakeGithub(backlog), repo: REPO, stateDir: stateDirectory }), /2 failed run\(s\) have no annotations read yet/);
    const next = fakeGithub(backlog);
    const runs = await readCiRuns({ github: next, repo: REPO, stateDir: stateDirectory });
    assert.equal(runs.length, 8);
    assert.equal(next.calls.filter((path) => /\/jobs/.test(path)).length, 2, "the six already read are not read again");
  });

  test("a failing list or jobs call throws", async () => {
    await assert.rejects(readCiRuns({ github: failingGithub(), repo: REPO, stateDir: freshDirectory() }), /502/);
    const jobsDown = { ...routes([failedRun(3)]), [jobsPath(3)]: DOWN };
    await assert.rejects(readCiRuns({ github: fakeGithub(jobsDown), repo: REPO, stateDir: freshDirectory() }), /502/);
  });
});

describe("readTrunkRuns", () => {
  test("is the workflow's runs on main, as the source reads them", async () => {
    const runs = [trunkRun({ id: 2, conclusion: "failure" }), trunkRun({ id: 1 })];
    const github = fakeGithub({ [TRUNK_RUNS]: { total_count: 2, workflow_runs: runs } });
    assert.deepEqual(await readTrunkRuns({ github, repo: REPO }), runs);
    assert.equal(github.calls.length, 1);
  });

  test("a failing call and a body with no runs both throw", async () => {
    await assert.rejects(readTrunkRuns({ github: failingGithub(), repo: REPO }), /502/);
    await assert.rejects(readTrunkRuns({ github: fakeGithub({ [TRUNK_RUNS]: { message: "Not Found" } }), repo: REPO }), /array was expected/);
  });

  test("DONE-WHEN 2 through the real core: a red main at 29 minutes sends nothing and at 31 sends ONE, and a green main sends nothing", async () => {
    const redSince = NOW - 30 * MINUTE;
    const red = [trunkRun({ id: 5, conclusion: "failure", updated_at: iso(redSince) }), trunkRun({ id: 4, updated_at: iso(redSince - 20 * MINUTE) })];
    const cases: [number, unknown[], number][] = [[29, red, 0], [31, red, 1], [31, [trunkRun({ id: 6, updated_at: iso(redSince) })], 0]];
    for (const [minutes, trunk, expected] of cases) {
      await assertRedMainMessages({ redSince, minutes, trunk, expected });
    }
  });
});

async function assertRedMainMessages({ redSince, minutes, trunk, expected }: RedMainCase) {
  let now = redSince + minutes * MINUTE;
  const { readers } = readersFor({ github: healthy({ trunk }) });
  const provider = createFakeProvider();
  const ledger = createLedger({ path: join(freshDirectory(), "ledger.jsonl"), now: () => now });
  const base = { github: unreadGithub(), provider, ledger, now: () => now, repo: REPO, milestonesPath: null, failureLogPath: null, readers, summary: { at: "08:00", timezone: "Europe/London" }, sources: HOST_SOURCES };
  await runWatch(base);
  const trunkMessages = provider.sent.filter((message) => /main is red/.test(message.text));
  assert.equal(trunkMessages.length, expected, `${minutes} minutes, ${trunk.length} run(s)`);
  if (expected === 0) return;
  now += MINUTE;
  await runWatch(base);
  assert.equal(provider.sent.filter((message) => /main is red/.test(message.text)).length, 1, "a second pass sends nothing more");
}
