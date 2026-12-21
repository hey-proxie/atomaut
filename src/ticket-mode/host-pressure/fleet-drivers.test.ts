// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the processes are made up in memory; none is read or signalled
/** HEY-246: a run drives the fleet by a fleet script, the fleet client or a declared job wait, is told by whole arguments, and stays protected for ten minutes */
import assert from "node:assert/strict";
import { test } from "node:test";
import { drivesFleet, fleetWatch, LOOK_MS, PROTECTED_MS } from "./fleet-drivers.ts";
import type { RunProcess } from "./run-processes.ts";
import { hostSample, scopeSample } from "./samples.test.support.ts";

const UNIT = "agent-org-run-HEY_1";
const OTHER = "agent-org-run-HEY_2";
const FLEET = ["fleet"];

test("HEY-246: an argument that is exactly a fleet script name drives the fleet, and a mention inside a longer argument does not", () => {
  assert.equal(drivesFleet(["pnpm", "run", "fleet:patch", "--all"], FLEET), true);
  assert.equal(drivesFleet(["node", "scripts/run.ts", "fleet:roll-out"], FLEET), true);
  assert.equal(drivesFleet(["claude", "-p", "please run fleet:patch on the hosts"], FLEET), false);
  assert.equal(drivesFleet(["grep", "-r", "fleet:patch", "."], FLEET), true, "an exact argument is a fleet script, whatever runs it");
  assert.equal(drivesFleet(["grep", "-r", "xfleet:patch", "fleet:", "."], FLEET), false);
});

test("HEY-246: the fleet client drives the fleet as the whole argv prefix, directly or as an interpreter's script", () => {
  assert.equal(drivesFleet(["fleet", "job", "status", "fj-1"], FLEET), true);
  assert.equal(drivesFleet(["/home/me/bin/fleet", "status"], FLEET), true);
  assert.equal(drivesFleet(["node", "/home/me/bin/fleet", "status"], FLEET), true);
  assert.equal(drivesFleet(["fleet-tool", "status"], FLEET), false);
  assert.equal(drivesFleet(["less", "fleet"], FLEET), false, "a program that is not an interpreter and only has it as an argument");
  assert.equal(drivesFleet(["node", "/x/fleet.ts", "job", "status"], ["node", "/x/fleet.ts"]), true);
  assert.equal(drivesFleet(["node", "/x/other.ts", "job", "status"], ["node", "/x/fleet.ts"]), false);
  assert.equal(drivesFleet(["node", "/x/fleet.ts"], ["node", "/x/fleet.ts", "job"]), false, "the whole prefix must be there");
  assert.equal(drivesFleet(["fleet"], []), false);
});

/** A guard over the `processes` made up for each unit, a clock the test moves, and the units whose outcome declares a job wait. */
function watched(processes: Record<string, string[][]>) {
  const clock = { now: 1_000_000, reads: 0, failing: false, slow: false };
  const waits = new Set<string>();
  const watch = fleetWatch({
    processes: async () => {
      clock.reads += 1;
      if (clock.failing) throw new Error("EACCES");
      if (clock.slow) return new Promise<never>(() => {});
      return Object.entries(processes).flatMap(([unit, all]) => all.map((argv, at) => ({ pid: at, unit, argv }) as unknown as RunProcess));
    },
    fleetCommand: () => FLEET, waitsOnJob: (unit) => waits.has(unit), now: () => clock.now,
  });
  const sample = hostSample({ scopes: [scopeSample({ unit: UNIT, scope: `${UNIT}-1.scope`, bytes: 1 }), scopeSample({ unit: OTHER, scope: `${OTHER}-1.scope`, bytes: 1 })] });
  return { watch, clock, waits, sample };
}

test("HEY-246: a run seen driving the fleet is protected for ten minutes after, and another run is not", async () => {
  const { watch, clock, sample } = watched({ [UNIT]: [["pnpm", "run", "fleet:patch"]], [OTHER]: [["claude"]] });
  await watch.look(sample);
  assert.deepEqual([watch.protects(UNIT, clock.now), watch.protects(OTHER, clock.now)], [true, false]);
  assert.equal(watch.protects(UNIT, clock.now + PROTECTED_MS - 1), true);
  assert.equal(watch.protects(UNIT, clock.now + PROTECTED_MS), false);
});

test("HEY-246: a look that fails or is late keeps the last answer, so a protected run is not freezable before its ten minutes end", async () => {
  const { watch, clock, sample } = watched({ [UNIT]: [["fleet", "status"]] });
  await watch.look(sample);
  const seen = clock.now;
  clock.failing = true;
  clock.now += 5000;
  await watch.look(sample);
  clock.failing = false;
  clock.slow = true;
  const started = Date.now();
  await watch.look(sample);
  assert.ok(Date.now() - started < LOOK_MS * 3, "the look is cut at its limit");
  assert.equal(watch.protects(UNIT, seen + 10_000), true);
  assert.equal(watch.protects(UNIT, seen + PROTECTED_MS), false, "and the time is counted from the last sight");
});

test("HEY-246: a run whose outcome declares a fleet job wait that has not ended is protected with no process showing it", async () => {
  const { watch, clock, waits, sample } = watched({});
  await watch.look(sample);
  assert.equal(watch.protects(UNIT, clock.now), false);
  waits.add(UNIT);
  assert.equal(watch.protects(UNIT, clock.now), true);
  waits.delete(UNIT);
  assert.equal(watch.protects(UNIT, clock.now), false);
});
