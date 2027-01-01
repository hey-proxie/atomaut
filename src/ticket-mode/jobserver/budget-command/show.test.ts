// @ts-check
/** HEY-143: what `atomaut budget` prints */
import assert from "node:assert/strict";
import { test } from "node:test";

import { hostSample, scopeSample } from "../../host-pressure/samples.test.support.ts";
import { command,GB } from "../budget-command.test.support.ts";
import { main } from "../budget-command.ts";
import type { CouldHoldLease, JobsAnswer } from "../budget-command.types.ts";
import { asked,UNIT_A } from "../desk.test.support.ts";
import { NOT_ANSWERING } from "../share/budget-share.ts";
import { calmDown, onBusyHost, withFourFree } from "./budget-hosts.test.support.ts";

test("HEY-143: budget prints jobs, memory and state, then why", async () => {
  const { deps, out } = await command();
  assert.equal(await main([], deps), 0);
  assert.deepEqual(out, ["jobs=12 memory=22.0GB state=calm\ncalm: all that is free but 2 cores and 2.0 GB kept for short work (12 of 16 cores, 22.0 GB)"]);
});

test("HEY-143: budget --json prints the budget as JSON", async () => {
  const { deps, out } = await command();
  await main(["--json"], deps);
  assert.deepEqual(JSON.parse(out[0]), { jobs: 12, memoryBytes: 22 * GB, state: "calm", reason: "calm: all that is free but 2 cores and 2.0 GB kept for short work (12 of 16 cores, 22.0 GB)" });
});

test("HEY-143: with no board, budget prints the local estimate and says so", async () => {
  const { deps, out } = await command({ served: false });
  assert.equal(await main([], deps), 0);
  assert.equal(out[0], `jobs=3 memory=3.0GB state=calm\nthis machine\n${NOT_ANSWERING}`);
  await main(["--json"], deps);
  assert.equal(JSON.parse(out[1]).note, NOT_ANSWERING);
});

test("HEY-246: atomaut budget reports no more jobs than a gigabyte of its memory each, and at least one", async () => {
  const { deps, out } = await command({ served: false });
  await main(["--json"], { ...deps, local: async () => ({ jobs: 16, memoryBytes: 5 * GB, state: "calm", reason: "" }) });
  await main(["--json"], { ...deps, local: async () => ({ jobs: 16, memoryBytes: GB / 4, state: "calm", reason: "" }) });
  assert.deepEqual(out.map((line) => (JSON.parse(line) as JobsAnswer).jobs), [5, 1]);
});

test("HEY-246: atomaut budget under pressure still says no jobs", async () => {
  const { deps, out } = await command({ served: false });
  await main(["--json"], { ...deps, local: async () => ({ jobs: 0, memoryBytes: 0, state: "pressure", reason: "" }) });
  assert.equal((JSON.parse(out[0]) as JobsAnswer).jobs, 0);
});

test("HEY-291: budget names a lease that has long held far less than it could, and --json lists it", async () => {
  const made = await onBusyHost();
  const { deps, desk, world, out } = made;
  desk.acquire({ pid: 1, name: "replay", elastic: true }, () => {});
  await main([], deps);
  assert.doesNotMatch(out[0], /could hold/);
  calmDown(made);
  world.now += 45 * 60_000;
  await main([], deps);
  assert.equal(out[1].split("\n", 3)[2], `replay (${UNIT_A}) has held 3 jobs for 46 min and could hold 12`);
  await main(["--json"], deps);
  assert.deepEqual(JSON.parse(out[2]).small.map((lease: CouldHoldLease) => lease.couldHold), [12]);
});

test("HEY-306: budget lists who waits, in text and JSON: name, run, asked, waited and what it waits for", async () => {
  const { deps, desk, world, out } = await withFourFree();
  await main([], deps);
  await main(["--json"], deps);
  assert.ok(!out.join("\n").includes("waiting"), out.join("\n"));
  desk.acquire({ pid: 1, name: "replay", jobs: 6, wait: true }, () => {});
  world.now += 2 * 60_000;
  await main([], deps);
  await main(["--json"], deps);
  assert.equal(out[2].split("\n").at(-1), `waiting: replay (${UNIT_A}) asked for 6 jobs 2 min ago: 4 free`);
  assert.deepEqual(JSON.parse(out[3]).waiting, [{ name: "replay", pid: 1, unit: UNIT_A, jobs: 6, since: 1000, waitedMs: 120_000, reason: "waits for CPU: asks for 6 jobs, 4 free", freeJobs: 4, holder: { name: "other", label: "HEY-2", jobs: 8, cores: 16 } }]);
});

test("HEY-501: budget names each lease its quota holds back, in words and in --json", async () => {
  const { deps, out, desk, world } = await command();
  const scope = `${UNIT_A}-cmd-9.scope`;
  asked(desk, { pid: 1, name: "break-check", jobs: 4, scope });
  world.sample = hostSample({ scopes: [scopeSample({ unit: UNIT_A, scope, bytes: GB, throttledShare: 1, quota: 4 })] });
  await main([], deps);
  await main(["--json"], deps);
  assert.ok(out[0].split("\n").includes(`break-check (${UNIT_A}) is held back by its CPU quota of 4 cores`), out[0]);
  assert.deepEqual(JSON.parse(out[1]).heldBack, [{ name: "break-check", unit: UNIT_A, cores: 4 }]);
});

test("HEY-501: a board that says nothing of leases held back, as an older one, prints nothing of them", async () => {
  const { deps, out } = await command();
  await main([], deps);
  await main(["--json"], deps);
  assert.doesNotMatch(out[0], /held back/);
  assert.equal("heldBack" in JSON.parse(out[1]), false);
});

test("HEY-616: budget says how many cores of a lease are lent and the most it used", async () => {
  const { deps, desk, world, out } = await command();
  const scope = "agent-org-run-HEY_1-cmd-1.scope";
  world.sample = hostSample({ scopes: [scopeSample({ unit: UNIT_A, scope, bytes: GB, cores: 2 })] });
  desk.acquire({ pid: 1, name: "check:changed", jobs: 8, ownJobs: true, suite: true, wide: true, scope }, () => {});
  for (let look = 0; look <= 12; look++) {
    world.now += 5000;
    desk.sweep();
  }
  await main([], deps);
  assert.match(out[0], /^check:changed \(HEY-1\) has 5 of its 8 cores lent: it used at most 2 in 60 s$/m);
});

test("HEY-655: budget names the run that holds the places on the line of an ask that has waited 10 minutes", async () => {
  const { deps, desk, world, out } = await command();
  desk.acquire({ pid: 1, name: "eval-calibrate", jobs: 12 }, () => {});
  desk.acquire({ pid: 2, name: "check-changed", jobs: 3, wait: true }, () => {});
  world.now += 10 * 60_000 - 1000;
  await main([], deps);
  assert.doesNotMatch(out[0], /holds/);
  world.now += 1000;
  await main([], deps);
  assert.match(out[1], /^waiting: check-changed .*; eval-calibrate \(HEY-1\) holds 12 of 16 cores$/m);
});
