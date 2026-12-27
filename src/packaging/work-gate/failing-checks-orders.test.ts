/** The gate's orders for red checks: a settled-red pull request, the failing-checks prompt, the base tip, and the required-check names. */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { forgetActivation } from "../../plugins/active.ts";
import { anyChecksRed } from "../../work-gate/pr-state.ts";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { requiredCheckNames, readBaseTip, baseTipWhenRed } from "../../work-gate/causes/pr-checks.ts";
import { redOnlyBySupersededRun } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";
import { seedWorld, noGh } from "./gate-builders-fixture.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/**
 * ONLY A CHECK THAT CAN HOLD THE PULL REQUEST COUNTS AS RED.
 *
 * MEASURED 2026-09-19: `main`'s branch protection requires exactly one check, `required_status_checks:
 * ["gate"]`, and `gate` is an aggregator whose `needs` names the nine jobs that matter. `sweep` lives in
 * `auto-arm.yml` and is in nobody's `needs` -- it went red on #1750 at 14:34Z, the gate woke
 * `worker-capture` to "fix the cause on that branch", and #1750 MERGED FOUR MINUTES LATER at 14:38:46Z.
 * The check was genuinely red; the wake could never have been useful.
 * @param entries the check runs as a `[name, conclusion]` pair each
 */
const rollupOf = (entries: [string, string][]) => entries.map(([name, conclusion]) => ({
  __typename: "CheckRun", name, status: "COMPLETED", conclusion,
}));

test("a real FAILURE beside a CANCELLED one is red even while something runs -- #1916", () => {
  const running = [{ name: "ts / run", status: "IN_PROGRESS" }];
  const cancelled = { name: "gate", status: "COMPLETED", conclusion: "CANCELLED" };
  const failed = { name: "changeset", status: "COMPLETED", conclusion: "FAILURE" };
  assert.equal(redOnlyBySupersededRun([cancelled], [cancelled, ...running]), true);
  assert.equal(redOnlyBySupersededRun([cancelled, failed], [cancelled, failed, ...running]), false,
    "only a cancellation is no-verdict; a failure has answered");
  assert.equal(redOnlyBySupersededRun([cancelled], [cancelled]), false, "nothing running: the last word");
  assert.equal(redOnlyBySupersededRun([], running), false, "no red at all is not this function's case");
});

test("the expensive question is asked only when something is red", () => {
  const green = { statusCheckRollup: rollupOf([["gate", "SUCCESS"]]) };
  const red = { statusCheckRollup: rollupOf([["gate", "FAILURE"]]) };
  const pending = { statusCheckRollup: [{ __typename: "CheckRun", name: "gate", status: "IN_PROGRESS" }] };
  assert.equal(anyChecksRed([green, pending]), false, "a healthy tick never pays the fourth call");
  assert.equal(anyChecksRed([green, red]), true);
  assert.equal(anyChecksRed([]), false);
});

/**
 * #2117: THE `pr-checks-failing` PROMPT CARRIES WHEN THE FAILING RUN STARTED AND WHETHER `main` MOVED
 * SINCE -- A FACT, NEVER A PREDICATE. #2087 (2026-09-23): the gate held `startedAt` and threw it away, and two
 * sessions reached opposite readings of one PR. The fixture is the row's own open-check.
 */
const RED_CI = { name: "ci", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-09-23T09:07:00Z" };

const REAL_RED_DRAFT = {
  number: 2087, isDraft: true, isCrossRepository: false, headRefOid: "06a5230817c14f3f6dedf986c7d722201e1333eb",
  statusCheckRollup: [RED_CI],
  author: { login: "worker-judge" }, comments: [], labels: [{ name: "session:worker-judge" }],
};

const TIP_AFTER = { sha: "b08d5486bcafe0000", date: "2026-09-23T09:15:13Z" };

const UNREADABLE_REQUIRED_SOURCES = Object.entries({ "no source gives a list": null, "an EMPTY required set": [] });

test("readBaseTip reads main's tip from the code host, and fails OPEN and LOUDLY on every unusable answer", () => {
  const world = seedWorld();
  world.gate.mainTip = TIP_AFTER;
  assert.deepEqual(readBaseTip(noGh), TIP_AFTER);
  const logged: string[] = [];
  const log = (line: string) => { logged.push(line); };
  world.failures.set("mainTipOf", new Error("HTTP 403\nrate limit"));
  assert.equal(readBaseTip(noGh, log), null);
  assert.match(logged[0], /CANNOT READ main's tip[^]*HTTP 403/);
  world.failures.clear();
  world.gate.mainTip = null;
  assert.equal(readBaseTip(noGh, log), null);
  world.gate.mainTip = { sha: "abc", date: "yesterday" };
  assert.equal(readBaseTip(noGh, log), null,
    "an unparseable date must not be compared -- NaN > NaN is false, which would read as `not moved`");
  world.gate.mainTip = { date: TIP_AFTER.date } as never;
  assert.equal(readBaseTip(noGh, log), null);
  for (const sha of ["", "not-a-sha", "abc", 12345]) {
    world.gate.mainTip = { sha, date: TIP_AFTER.date } as never;
    assert.equal(readBaseTip(noGh, log), null,
      `a tip whose sha is ${JSON.stringify(sha)} is unusable, so the prompt says UNKNOWN rather than quoting a blank`);
  }
});

test("the tip is read ONLY on a red tick, and declared in GH_READS beside requiredCheckNames", () => {
  const world = seedWorld();
  let reads = 0;
  let tip: typeof TIP_AFTER | null = TIP_AFTER;
  const countedTip = () => {
    reads += 1;
    return tip;
  };
  Object.defineProperty(world.gate, "mainTip", { get: countedTip, set: (value) => { tip = value; }, configurable: true });
  const green = { ...REAL_RED_DRAFT, statusCheckRollup: [{ ...RED_CI, conclusion: "SUCCESS" }] };
  assert.equal(baseTipWhenRed([green], noGh), null);
  assert.equal(baseTipWhenRed([], noGh), null);
  assert.equal(reads, 0, "a healthy tick pays nothing");
  assert.deepEqual(baseTipWhenRed([REAL_RED_DRAFT], noGh), TIP_AFTER);
  assert.equal(reads, 1, "a red tick pays exactly one call");
  assert.ok(GH_READS.conditionalOnRedBase.includes("readBaseTip"));
  assert.ok(GH_READS.unconditional.every((r: string) => !r.includes("readBaseTip")), "never unconditional");
});

/**
 * FAILING OPEN IN SILENCE IS INDISTINGUISHABLE FROM NEVER HAVING WORKED -- #2106.
 *
 * `requiredCheckNames` returned `null` on EVERY tick from the day #1750 shipped until 2026-09-23, and the only sign was a bare `gh: Not Found (HTTP 404)` on stderr beside an exit 0. Four days of a dead optimisation.
 * There was never a correctness bug: the fallback counts every check, so no red pull request went unreported. What was lost is the saving, and nothing said so.
 *
 * THE TEST DRIVES THE UNREADABLE CASE AND ASSERTS BOTH HALVES, because `null` alone is what the old code already did. Only the report is new, and a test that checked the `null` would pass against the defect.
 * Which endpoints the code host asks, how it unions the rulesets' lists and what its own report quotes are the plugin's (`plugins/github/rows/required-contexts.test.ts`, moved there with the reader, #5020 and #2331).
 */
const requiredWithLog = () => {
  const lines: string[] = [];
  const required = requiredCheckNames(noGh, (line) => { lines.push(line); });
  return { required, lines };
};

test("requiredCheckNames: the contexts the code host reads are returned and say NOTHING; none readable is null with ONE report that names what the gate does about it -- #2106, #2331, #5020", () => {
  const world = seedWorld();
  world.gate.requiredChecks = ["gate", "verify"];
  const healthy = requiredWithLog();
  assert.deepEqual(healthy.required, ["gate", "verify"], "the successful read is unchanged");
  assert.deepEqual(healthy.lines, [], "a gate that CAN read the contexts says NOTHING: the report cannot become tick noise on a healthy gate");
  for (const [name, contexts] of UNREADABLE_REQUIRED_SOURCES) {
    world.gate.requiredChecks = contexts;
    assertUnreadableRequiredChecks(name);
  }
});

function assertUnreadableRequiredChecks(name: string) {
  const unreadable = requiredWithLog();
  assert.equal(unreadable.required, null, `${name}: unknown, never [] (which would read as "nothing blocks a merge")`);
  assert.equal(unreadable.lines.length, 1, name);
  assert.match(unreadable.lines[0], /^CANNOT READ the required checks: /, name);
  assert.match(unreadable.lines[0], /Falling back to EVERY check on the head/, `${name}: the consequence is part of the report`);
}
