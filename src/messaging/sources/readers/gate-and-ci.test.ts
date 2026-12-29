import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { present } from "../../../lib/present.ts";
import { COMPLETION_FILE, writeCompletion } from "../../../lib/state-files/tick-completion.ts";
import { ciPermissionEvents, observeIncidents } from "../incidents.ts";
import { readCiRuns, readGateUnit, readLastTick, SYSTEMD_PROPERTIES } from "../readers.ts";
import type { AskOptions } from "./gate-and-ci.types.ts";
import { annotationsPath, CI_RUNS, DOWN, failingGithub, fakeGithub, freshDirectory, healthy, iso, jobsPath, MINUTE, NOW, observeHost, readersFor, REPO, seconds, systemdShow, trunkRun } from "./readers-fixture.test.support.ts";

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

/**
 * A completion record that holds the given text, whatever it is; returns its path.
 * @param content the text the record file holds
 */
function recordHolding(content: string) {
  const path = recordIn(null);
  writeFileSync(path, content);
  return path;
}

/**
 * A completion record at the given time (and exit code), in a folder of its own; returns its path.
 * @param at the time the record holds, or null for none
 * @param exit the exit code the record holds
 */
function recordIn(at: number | null, exit = 0) {
  const path = join(freshDirectory(), COMPLETION_FILE);
  if (at !== null) writeCompletion(path, { at, exit });
  return path;
}

describe("readGateUnit", () => {
  const RAN = 1_790_950_909;
  const COMPLETED = (RAN - 120) * 1000;
  const ask = (text: string | Error, { recordPath = recordIn(COMPLETED) }: AskOptions = {}) => {
    const calls: string[][] = ([]);
    const read = readGateUnit({ unit: "example-work-tick.service", recordPath, systemctl: async (argv) => { calls.push(argv); if (Error.isError(text)) throw text; return text; } });
    return { read, calls };
  };

  test("a unit that is running reads not failed: it last RAN when it went inactive, and a tick last COMPLETED when the record says", async () => {
    const { read, calls } = ask(systemdShow({ ActiveState: "activating", StateChangeTimestamp: "@1790950951", InactiveEnterTimestamp: `@${RAN}` }));
    assert.deepEqual(await read, { failed: false, lastRunAt: RAN * 1000, lastRecordAt: COMPLETED });
    assert.deepEqual(calls, [["--user", "show", "example-work-tick.service", "--timestamp=unix", "-p", SYSTEMD_PROPERTIES]]);
  });

  test("a failed unit reads failed, and when it entered that state", async () => {
    const { read } = ask(systemdShow({ ActiveState: "failed", StateChangeTimestamp: "@1790951000", InactiveEnterTimestamp: `@${RAN}` }));
    assert.deepEqual(await read, { failed: true, failedAt: 1_790_951_000 * 1000, lastRunAt: RAN * 1000, lastRecordAt: COMPLETED });
  });

  test("the record's time is what a tick that exited ATTENTION left, so the organisation waiting is not the gate crashing", async () => {
    const { read } = ask(systemdShow({ ActiveState: "inactive", StateChangeTimestamp: `@${RAN}`, InactiveEnterTimestamp: `@${RAN}` }), { recordPath: recordIn(COMPLETED, 1) });
    const reading = await read;
    assert.equal(reading.lastRecordAt, COMPLETED);
  });

  test("a failing systemctl, a unit it knows no run of, no unit name and unparseable output all throw", async () => {
    await assert.rejects(ask(new Error("Failed to connect to bus")).read, /bus/);
    await assert.rejects(ask(systemdShow({ ActiveState: "inactive", StateChangeTimestamp: "", InactiveEnterTimestamp: "" })).read, /no such time/);
    await assert.rejects(ask(systemdShow({ ActiveState: "inactive", StateChangeTimestamp: "@0", InactiveEnterTimestamp: "@0" })).read, /no such time/);
    await assert.rejects(ask("garbage").read, /no ActiveState/);
    await assert.rejects(readGateUnit({ unit: undefined, recordPath: recordIn(COMPLETED), systemctl: async () => "" }), /name is not known/);
  });

  test("an ABSENT or UNREADABLE completion record is a thrown TypeError, never a clean reading", async () => {
    const running = systemdShow({ ActiveState: "inactive", StateChangeTimestamp: `@${RAN}`, InactiveEnterTimestamp: `@${RAN}` });
    await assert.rejects(ask(running, { recordPath: recordIn(null) }).read, (error) => error instanceof TypeError && /no work-tick completion record/.test(error.message));
    const shapes: [string, RegExp][] = [["not json", /is not JSON/], ["{}", /numeric `at`/], ['{"at":"soon","exit":0}', /numeric `at`/], ['{"at":1}', /integer `exit`/]];
    for (const [content, why] of shapes) {
      await assert.rejects(ask(running, { recordPath: recordHolding(content) }).read, (error) => error instanceof TypeError && why.test(error.message), content);
    }
  });

  test("through the source: a tick that completed 3 minutes ago is quiet, 8 minutes ago is the gate down (the positive control)", async () => {
    const unitText = systemdShow({ ActiveState: "active", StateChangeTimestamp: seconds(NOW - MINUTE), InactiveEnterTimestamp: seconds(NOW - MINUTE) });
    for (const [age, expected] of [[3, 0], [8, 1]]) {
      const { events } = await observeHost({ github: healthy(), unitText, completedAt: NOW - age * MINUTE });
      assert.equal(events.filter((event) => event.key === "incident:gate-crash" && event.resolved === false).length, expected, `${age} minutes`);
    }
  });

  test("through the source, the 2026-10-02 shape: the unit ran a minute ago and a tick last completed 2 hours ago is the gate down, and says so", async () => {
    const unitText = systemdShow({ ActiveState: "inactive", StateChangeTimestamp: seconds(NOW - MINUTE), InactiveEnterTimestamp: seconds(NOW - MINUTE) });
    const { readers } = readersFor({ github: healthy(), unitText, completedAt: NOW - 2 * 60 * MINUTE });
    const { events } = await observeIncidents({ now: () => NOW, readers, log: () => {} });
    const down = events.find((event) => event.key === "incident:gate-crash");
    assert.ok(down, "the gate-crash event is sent");
    assert.equal(down.resolved, false);
    assert.match(String(down.text), /last tick that COMPLETED was at 2026-10-02T10:00:00\.000Z \(2h 00m ago\), and ticks are still starting/);
  });

  test("through the source: no record at all is cannot-ask for that kind and NO event, not an all-clear", async () => {
    const lines = ([]);
    const { readers, stateDir } = readersFor({ github: healthy() });
    rmSync(join(stateDir, COMPLETION_FILE));
    const { events, cannotAsk } = await observeIncidents({ now: () => NOW, readers, log: (line) => { lines.push(line); } });
    assert.equal(events.filter((event) => event.key === "incident:gate-crash").length, 0);
    assert.deepEqual(cannotAsk.map(({ source }) => source), ["incident:gate-crash"]);
    assert.match(cannotAsk[0].reason, /no work-tick completion record/);
  });
});

describe("readLastTick: when the gate last COMPLETED a tick", () => {
  test("is the record's time, and no record is a throw naming that no tick is known to have completed", () => {
    const path = join(freshDirectory(), COMPLETION_FILE);
    writeCompletion(path, { at: NOW - 4 * MINUTE, exit: 0 });
    assert.deepEqual(readLastTick({ recordPath: path }), { at: NOW - 4 * MINUTE });
    assert.throws(() => readLastTick({ recordPath: join(freshDirectory(), COMPLETION_FILE) }), /no tick is known to have completed/);
  });
});
