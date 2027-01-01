import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { fakePullUrl } from "../../plugins/fakes/code-host.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { faultInjection } from "./command.ts";
import { FIXTURE_REPOSITORY } from "./fault-pulls.ts";
import { KEYS, runScenario, SCENARIOS } from "./scenarios.ts";
import type { AsyncWork, CommandRun, CountedFetchValue, FetchCounter, Scenario } from "./scenarios.types.ts";
import { stuckOf } from "./stuck-runs.ts";
import type { ScenarioResult } from "./stuck-runs.types.ts";

const scenarioNamed = (name: string): Scenario => present(SCENARIOS.find((scenario) => scenario.name === name), "the scenario with the given name");

/** `run`, with `globalThis.fetch` replaced by one that counts its calls and refuses them; it is put back however `run` ends. */
async function countingFetch<T>(run: AsyncWork<T>): Promise<CountedFetchValue<T>> {
  const real = globalThis.fetch;
  const counted = refuseCountingFetch();
  try {
    return { value: await run(), fetches: counted.fetches };
  } finally {
    globalThis.fetch = real;
  }
}

function refuseCountingFetch(): FetchCounter {
  const counted: FetchCounter = { fetches: 0 };
  globalThis.fetch = (async () => { counted.fetches += 1; throw new Error("the fault-injection fixture made a network call"); }) as typeof fetch;
  return counted;
}

/**
 * The command's report and exit code, checked against the code it should end with and the lines its report should hold.
 * @param report the command's report
 * @param report.stdout what the command printed
 * @param report.code the exit code the command ended with
 * @param expected the exit code it should end with
 * @param lines the lines its report should hold, each as a pattern
 */
function assertReport({ stdout, code }: CommandRun, expected: number, lines: readonly RegExp[]): void {
  assert.equal(code, expected);
  for (const line of lines) assert.match(stdout, line);
}

const NAMES = ["linear-5xx", "herdr-killed", "check-cancelled", "merge-queue-ejection", "update-during-run", "worker-crash", "provider-outage", "merge-conflict", "queue-to-closure"];

/**
 * The kinds of a run's log, in order.
 * @param result the scenario's result
 * @param key the run's ticket
 */
const kindsOf = (result: ScenarioResult, key: string): string[] => logOf(result, key).map((event) => event.kind);

/** The status each run of `result` reads, by ticket. */
const statusesOf = (result: ScenarioResult) => Object.fromEntries(result.runs.map(({ key, status }) => [key, status]));

/** Each run of `result` ended on its worker's own `checked`, none stuck, and the four checks hold. */
function assertRecovered(result: ScenarioResult): void {
  assert.deepEqual(statusesOf(result), { "FIX-1": "checked", "FIX-2": "checked" });
  assert.deepEqual(stuckOf(result), []);
  assert.deepEqual(result.violations, []);
}

/** The pull request the fixture opens for `key`'s run. */
const pullOf = (key: string): string => fakePullUrl(FIXTURE_REPOSITORY, Number(key.replaceAll(/\D/g, "")));

/**
 * The run log of `key`'s run, as the scenario left it.
 * @param result the scenario's result
 * @param key the ticket's key
 */
const logOf = (result: ScenarioResult, key: string): readonly RunEvent[] => present(result.runs.find((run) => run.key === key), "the run of the key in the result").log;

test("the command runs every scenario, every run of each recovers or shows its reason, it reports no stuck runs and exits 0, and no call reaches the network", async () => {
  assert.deepEqual(SCENARIOS.map(({ name }) => name), NAMES);
  const { value, fetches } = await countingFetch(() => faultInjection(undefined));
  assert.equal(fetches, 0, "every fake is in memory");
  assertReport(value, 0, [...NAMES.map((name) => new RegExp(String.raw`^${name} \(.+\): no stuck runs$`, "m")), /^No run was left stuck with no reason shown\.$/m]);
});

test("Linear 5xx: the fault reaches the board, which says the tracker could not answer, and both runs end on their workers' outcomes once it is over", async () => {
  const result = await runScenario(scenarioNamed("linear-5xx"));
  assert.ok(result.journal.some((line) => line.includes("Linear answered 503")), "the board met the 5xx");
  assert.deepEqual(result.runs.map(({ key, status }) => [key, status]), KEYS.map((key) => [key, "checked"]));
  assert.deepEqual(stuckOf(result), []);
  assert.deepEqual(result.violations, []);
});

test("herdr killed: the board meets the dead server, sees the restart, starts each run again with its environment, and both end on their workers' outcomes", async () => {
  const result = await runScenario(scenarioNamed("herdr-killed"));
  assert.ok(result.journal.some((line) => line.includes("the herdr server is not running")), "the board met the dead server");
  assert.ok(KEYS.every((key) => result.journal.some((line) => line.includes(`${key} was started again`))), "each run was started again after the restart");
  assert.deepEqual(result.runs.map(({ key, status }) => [key, status]), KEYS.map((key) => [key, "checked"]));
  assert.deepEqual(stuckOf(result), []);
  assert.deepEqual(result.violations, []);
});

test("check cancelled: the board reruns each cancelled run; FIX-1's rerun goes green and its pull request merges, and the card of FIX-2, cancelled every time, says the board stopped rerunning", async () => {
  const result = await runScenario(scenarioNamed("check-cancelled"));
  assert.deepEqual(result.runs.map(({ key, status }) => [key, status]), [["FIX-1", "completed"], ["FIX-2", "awaiting-review"]]);
  assert.ok(logOf(result, "FIX-1").some((event) => event.kind === "cancelled-rerun" && event.url === pullOf("FIX-1")), "the board reran FIX-1's cancelled run");
  assert.match(result.runs[1].reason ?? "", /cancelled 3 times, the board has stopped rerunning it/);
  assert.deepEqual(stuckOf(result), []);
  assert.deepEqual(result.violations, []);
});

test("check cancelled, on a code host that cannot rerun a run: neither pull request merges and nothing on either card says why, so both runs are listed stuck and the command exits 1", async () => {
  const cancelled = scenarioNamed("check-cancelled");
  const unrerunnable: Scenario = {
    ...cancelled,
    name: "check-cancelled-no-rerun",
    inject: async (fixture, crew) => {
      fixture.codeHostCannotRerunRuns();
      await cancelled.inject(fixture, crew);
    },
  };
  assertReport(await faultInjection(["check-cancelled-no-rerun"], [unrerunnable]), 1, [/^ {2}FIX-1: awaiting-review, no reason shown$/m, /^ {2}FIX-2: awaiting-review, no reason shown$/m, /^2 runs left stuck with no reason shown\.$/m]);
});

test("merge-queue ejection: the board puts FIX-1's pull request back in the queue for a registry error with no round, and it merges; FIX-2's card names its removal by a person and says a person decides", async () => {
  const result = await runScenario(scenarioNamed("merge-queue-ejection"));
  assert.deepEqual(result.runs.map(({ key, status }) => [key, status]), [["FIX-1", "completed"], ["FIX-2", "needs-you"]]);
  assert.ok(result.journal.some((line) => line.includes("FIX-2: removed from the merge queue by fixture-maintainer: manual")), "the board named the person's removal");
  assert.match(result.runs[1].reason ?? "", /is not merging .*: a person decides$/);
  assert.deepEqual(logOf(result, "FIX-1").filter((event) => event.kind === "round"), [], "no worker round was started for the registry's failure");
  assert.deepEqual(stuckOf(result), []);
  assert.deepEqual(result.violations, []);
});

test("update during a run: the restart lands while FIX-2's workspace opens; the new instance re-adopts FIX-1, queues FIX-2 again with nothing lost, and both end on their workers' outcomes", async () => {
  const result = await runScenario(scenarioNamed("update-during-run"));
  assert.deepEqual(logOf(result, "FIX-2").flatMap((event) => (event.kind === "requeued" ? [event.why] : [])), ["restart"], "FIX-2 was queued again because of the restart, not lost in it");
  assert.equal(logOf(result, "FIX-1").filter((event) => event.kind === "started").length, 1, "FIX-1 was adopted, not started a second time");
  assert.deepEqual(result.runs.map(({ key, status }) => [key, status]), KEYS.map((key) => [key, "checked"]));
  assert.deepEqual(stuckOf(result), []);
  assert.deepEqual(result.violations, []);
});

test("a run whose agent wedges after herdr's restart is listed as stuck with no reason shown, with its run log, and the command exits 1", async () => {
  const herdrKilled = scenarioNamed("herdr-killed");
  const wedged: Scenario = {
    name: "wedged",
    faults: "FIX-1's agent wedges at work",
    inject: async (fixture, crew) => {
      await herdrKilled.inject(fixture, crew);
      for (let pass = 0; pass < 6 && fixture.entry("FIX-1")?.pane === "w1:p1"; pass += 1) await fixture.pass(30_000);
      assert.notEqual(fixture.entry("FIX-1")?.pane, "w1:p1", "the board started FIX-1 again in a pane of its own");
      crew.wedge("FIX-1");
      fixture.working("FIX-1");
      crew.step();
    },
  };
  assertReport(await faultInjection(["wedged"], [wedged]), 1, [
    /^wedged \(FIX-1's agent wedges at work\): 1 stuck with no reason shown$/m, /^ {2}FIX-1: working, no reason shown$/m, /^ {2}FIX-2: checked: /m,
    /^ {2}run log of FIX-1:\n {4}\S+ queued/m, /^ {4}\S+ started /m, /^1 run left stuck with no reason shown\.$/m,
  ]);
});

test("a scenario the command does not know is refused by name, with the ones it knows, and nothing runs", async () => {
  const { stdout, stderr, code } = await faultInjection(["linear-5xx", "nope"]);
  assert.equal(code, 2);
  assert.equal(stdout, "");
  assert.equal(stderr, `fault-injection: no scenario named nope; the scenarios are ${NAMES.join(", ")}\n`);
});

test("one scenario named runs only that one", async () => {
  const { stdout } = await faultInjection(["herdr-killed"]);
  assert.doesNotMatch(stdout, /linear-5xx/);
  assert.match(stdout, /^herdr-killed /m);
});

test("worker crash: FIX-1's run ends crashed and stays so until a person's Retry, which keeps its commit and ends on the new worker's outcome", async () => {
  const result = await runScenario(scenarioNamed("worker-crash"));
  assert.deepEqual(logOf(result, "FIX-1").flatMap((event) => (event.kind === "finished" ? [event.outcome] : [])), ["crashed", "checked"]);
  assert.deepEqual(logOf(result, "FIX-1").flatMap((event) => (event.kind === "requeued" ? [event.why] : [])), ["retry"], "only the person's Retry queued it again");
  assert.equal(kindsOf(result, "FIX-1").filter((kind) => kind === "started").length, 2);
  assert.equal(kindsOf(result, "FIX-2").filter((kind) => kind === "started").length, 1, "the other run is left alone");
  assertRecovered(result);
});

test("provider outage: both runs keep their agents, are told to carry on until the provider answers, and end on their workers' outcomes", async () => {
  const result = await runScenario(scenarioNamed("provider-outage"));
  for (const key of KEYS) {
    assert.ok(result.journal.some((line) => line.includes(`${key}: told to carry on after the model provider did not answer (3 of 7)`)), "told until it answered");
    assert.equal(kindsOf(result, key).includes("requeued"), false, "no fresh agent and no second start");
  }
  assertRecovered(result);
});

test("merge conflict: the board starts a conflict round for FIX-1, its worker resolves it, and both pull requests merge", async () => {
  const result = await runScenario(scenarioNamed("merge-conflict"));
  assert.deepEqual(statusesOf(result), { "FIX-1": "completed", "FIX-2": "completed" });
  assert.equal(kindsOf(result, "FIX-1").filter((kind) => kind === "round").length, 1);
  assert.equal(kindsOf(result, "FIX-2").includes("round"), false);
  assert.deepEqual(stuckOf(result), []);
  assert.deepEqual(result.violations, []);
});
