/** HEY-624: the CPU waiting a scope's quota explains holds nothing for the pressure watch, which stops no command for it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { scopeWatch } from "../resource-use/scope-use.ts";
import type { HostSample, ScopeSample, ServiceSample } from "../sample.types.ts";
import { GB, hostSample, scopeSample, stall } from "../samples.test.support.ts";
import { cpuStall } from "../state.ts";
import type { Case } from "./quota-wait.test.types.ts";
import { stallBeyondQuota } from "./quota-wait.ts";
import { CPU_SOME, FIRST, MINUTE_LOOKS, pane, rig, SECOND } from "./watch.test.support.ts";
import type { Grow } from "./watch.types.ts";

const scopeOf = (unit: string, over: Partial<ScopeSample>): ScopeSample => scopeSample({ unit, scope: `${unit}-1.scope`, bytes: GB, ...over });

/** A full host whose waiting is the second run's, stopped by its quota of one core; the first run, inside its quota of 8, waits `firstWaits` percent. */
const throttledBeside = (firstWaits: number): Partial<HostSample> => ({
  ...CPU_SOME, inUse: 0.95,
  scopes: [scopeOf(FIRST, { quota: 8, throttledShare: 0, cpuSome: firstWaits }), scopeOf(SECOND, { quota: 1, throttledShare: 0.95, cpuSome: 95 })],
});

/** The first run's booked command uses nearly all the CPU of `host`: what it holds, and what to call before each look to grow it. */
function busyFirst(host: ReturnType<typeof rig>): Grow {
  host.put(...pane(FIRST, 10, { command: "node burn.js" }), ...pane(SECOND, 20));
  return () => {
    const burner = present(host.table.get(13), "the process with pid 13");
    host.table.set(13, { ...burner, cpuTicks: burner.cpuTicks + 450 });
  };
}

test("HEY-624: CPU waiting that another scope's quota caused names and stops nothing after 10 minutes", async () => {
  const host = rig();
  const grow = busyFirst(host);
  await host.looks(10 * MINUTE_LOOKS + 2, grow, throttledBeside(5));
  assert.deepEqual([host.signals(), host.sent, host.told], [[], [], []]);
});

test("HEY-624: a run that waits beyond its own quota beside a throttled one is named at 5 minutes and stopped at 10", async () => {
  const host = rig();
  const grow = busyFirst(host);
  await host.looks(5 * MINUTE_LOOKS + 1, grow, throttledBeside(60));
  assert.equal(host.signals()[0]?.key, "HEY-1");
  assert.deepEqual(host.sent, []);
  await host.looks(5 * MINUTE_LOOKS + 1, grow, throttledBeside(60));
  assert.deepEqual(host.sent, ["SIGTERM 13"]);
});

test("HEY-624: waiting at exactly the 40 percent mark holds, and its run is named", async () => {
  const host = rig();
  const grow = busyFirst(host);
  await host.looks(5 * MINUTE_LOOKS + 1, grow, { psi: { memory: stall(), cpu: stall(40), io: stall() } });
  assert.equal(host.signals()[0]?.key, "HEY-1");
});

test("HEY-624: a hold ends after 3 looks at which only waiting a quota explains is left", async () => {
  const host = rig();
  const grow = busyFirst(host);
  await host.looks(5 * MINUTE_LOOKS + 1, grow, throttledBeside(60));
  assert.equal(host.signals().length, 1);
  await host.looks(2, grow, throttledBeside(5));
  assert.equal(host.signals().length, 1);
  await host.looks(1, grow, throttledBeside(5));
  assert.deepEqual(host.signals(), []);
});

test("HEY-624: with nothing throttled the figure is cpuStall's, under and over 80% of the processors in use", () => {
  const scopes = [
    [scopeOf(FIRST, { cpuSome: 30 }), scopeOf(SECOND, { cpuSome: 99, isHeld: true })],
    [scopeOf(FIRST, { quota: 8, throttledShare: 0, cpuSome: 30 }), scopeOf(SECOND, { quota: 1, throttledShare: 0, cpuSome: 99, isHeld: true })],
  ];
  const figures = scopes.flatMap((each) => [0.5, 0.95].map((inUse) => {
    const sample = hostSample({ ...CPU_SOME, inUse, scopes: each });
    return [stallBeyondQuota(sample), cpuStall(sample)];
  }));
  assert.deepEqual(figures, [[30, 30], [95, 95], [30, 30], [95, 95]]);
});

const FREE_SERVICE: ServiceSample = { service: "a.service", bytes: GB, recentBytes: GB, cpuSome: 80 };

const CASES: readonly Case[] = [
  ["two throttled scopes add up in the host's term", 90, [scopeOf(FIRST, { quota: 1, throttledShare: 0.3 }), scopeOf(SECOND, { quota: 1, throttledShare: 0.4 })], [], 20],
  ["a quota with no throttled share yet counts as fully throttled", 90, [scopeOf(FIRST, { quota: 1, cpuSome: 70 })], [], 0],
  ["a scope with neither a quota nor a share explains nothing", 90, [scopeOf(FIRST, {})], [], 90],
  ["a scope's waiting beyond its own quota counts, whatever the others explain", 90, [scopeOf(FIRST, { quota: 1, throttledShare: 0.2, cpuSome: 65 }), scopeOf(SECOND, { quota: 1, throttledShare: 1, cpuSome: 90 })], [], 45],
  ["a service held to a share is left out", 90, [scopeOf(FIRST, { quota: 1, throttledShare: 1 })], [{ ...FREE_SERVICE, isHeld: true }], 0],
  ["a free service counts", 90, [scopeOf(FIRST, { quota: 1, throttledShare: 1 })], [FREE_SERVICE], 80],
  ["a scope and a free service with no waiting figure add none", 90, [scopeOf(FIRST, { quota: 1, throttledShare: 1 }), scopeOf(SECOND, {})], [{ service: "b.service", bytes: GB, recentBytes: GB }], 0],
  ["it is never under 0", 10, [scopeOf(FIRST, { quota: 1, throttledShare: 1, cpuSome: 20 })], [], 0],
  ["it is never over cpuStall", 50, [], [FREE_SERVICE], 50],
];

test("HEY-624: what is left of the CPU waiting once what quotas explain is taken off", () => {
  const results = CASES.map(([name, some, scopes, services, left]) => {
    const sample = hostSample({ psi: { memory: stall(), cpu: stall(some), io: stall() }, inUse: 0.95, scopes, services });
    return { got: [name, stallBeyondQuota(sample)], expected: [name, left] };
  });
  assert.deepEqual(results.map(({ got }) => got), results.map(({ expected }) => expected));
});

test("HEY-624: an idle scope with a quota, which the kernel counts no periods for, takes nothing off once it is seen twice", () => {
  const watch = scopeWatch();
  const idle = scopeOf(FIRST, { quota: 1, cpuUsec: 1, periods: 40, throttled: 0, cpuSome: 0 });
  watch(hostSample({ at: 0, scopes: [idle] }));
  const seenTwice = watch(hostSample({ ...CPU_SOME, at: 5000, inUse: 0.95, scopes: [idle] }));
  assert.equal(stallBeyondQuota(seenTwice), 95);
});
