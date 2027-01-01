/** Each of the four things that hold after a recovery, broken on purpose on the fixture instance and seen reported. */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { faultInjection } from "./command.ts";
import { brokenInvariants } from "./invariants.ts";
import type { Breach, Observed } from "./invariants.types.ts";
import { runScenario } from "./scenarios.ts";
import type { Scenario } from "./scenarios.types.ts";

/** A scenario that runs both tickets to work, then does `breach`. */
const breaking = (breach: Breach): Scenario => ({
  name: "broken",
  faults: "one of the four, broken on purpose",
  inject: async (fixture, crew) => {
    await fixture.pass();
    crew.step();
    await breach(fixture);
  },
});

const violationsAfter = async (breach: Breach) => {
  const { violations } = await runScenario(breaking(breach));
  return violations;
};

test("an external action made twice is reported, and fails the command", async () => {
  const twice = breaking(async (fixture) => {
    await fixture.tracker.comment("FIX-1", "done");
    await fixture.tracker.comment("FIX-1", "done");
  });
  const { code, stdout } = await faultInjection(["broken"], [twice]);
  assert.equal(code, 1);
  assert.match(stdout, /^ {2}made twice: FIX-1: comment: done$/m);
});

test("a second workspace open for one ticket is an action made twice, and one left open by an ended run is a stale claim", async () => {
  const violations = await violationsAfter((fixture) => {
    fixture.herdr.run(["workspace", "create", "--label", "t-fix-1"]);
  });
  assert.ok(violations.includes("made twice: FIX-1 had two workspaces open"), violations.join("\n"));
  assert.ok(violations.includes("stale claim: FIX-1's run ended and still holds workspace w1"), violations.join("\n"));
});

test("a commit that is gone from the run's folder is lost work", async () => {
  assert.deepEqual(await violationsAfter((fixture) => rmSync(join(ticketDirectory(fixture.settings, "FIX-1"), "commit-1"))), ["lost: FIX-1's commit commit-1 is gone"]);
});

test("a ticket completed while its pull request has not merged is falsely complete, and that open pull request the run never recorded is lost", async () => {
  const violations = await violationsAfter(async (fixture) => {
    const url = fixture.pulls.open("FIX-1", fixture.now());
    fixture.pulls.conflict(url);
    await fixture.tracker.complete("FIX-1", "done early");
  });
  assert.deepEqual(violations, [
    "lost: FIX-1's run has no record of its open pull request https://github.com/fixture/app/pull/1",
    "falsely complete: FIX-1 reads completed while https://github.com/fixture/app/pull/1 has not merged",
  ]);
});

const HELD: Observed = { queued: ["FIX-1"], runs: [{ key: "FIX-1", status: "checked", isOver: true, pulls: [] }], writes: [], doubled: [], workspaces: [], commits: [], pulls: [], outcomes: new Map([["FIX-1", new Set(["checked"])]]) };

test("a run that holds all four has no breach; a queued ticket gone from the queue and a checked run no worker wrote are breaches", () => {
  assert.deepEqual(brokenInvariants(HELD), []);
  assert.deepEqual(brokenInvariants({ ...HELD, runs: [] }), ["lost: FIX-1 is no longer on the queue"]);
  assert.deepEqual(brokenInvariants({ ...HELD, outcomes: new Map() }), ["falsely complete: FIX-1 reads checked, which no worker of it wrote"]);
});

test("an open pull request on record for another ticket's run only is lost work of its own ticket", () => {
  const url = "https://github.com/fixture/app/pull/1";
  const runs = [...HELD.runs, { key: "FIX-2", status: "checked" as const, isOver: true, pulls: [url] }];
  const outcomes = new Map([["FIX-1", new Set(["checked"])], ["FIX-2", new Set(["checked"])]]);
  assert.deepEqual(brokenInvariants({ ...HELD, runs, outcomes, pulls: [{ key: "FIX-1", url, isMerged: false }] }), [`lost: FIX-1's run has no record of its open pull request ${url}`]);
});

test("a run parked for a person keeps its workspace, which is no stale claim", async () => {
  const { runs, violations } = await runScenario({
    name: "parked",
    faults: "none: FIX-1's worker asks a question",
    inject: async (fixture, crew) => {
      crew.endWith("FIX-1", { kind: "needs-human", reason: "a question" });
      await fixture.pass();
    },
  });
  assert.equal(runs.find((run) => run.key === "FIX-1")?.status, "needs-you");
  assert.deepEqual(violations, []);
});
