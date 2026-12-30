/** HEY-541: a lease whose command named no cores gives back those it does not use, and grows again when it gets busy */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { ScopeSample } from "../host-pressure/sample.types.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { fullJobs } from "./booking/ledger.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Desk } from "./desk.ts";
import type { Ask, Lease } from "./index.types.ts";
import type { BeforeLook, MovedWorld, StartedIdle, Step, Stepping } from "./resizing/idle-cores.test.types.ts";

const LOOK_MS = 5000;
const MINUTE = 60_000;
const SCOPE = "agent-org-run-HEY_1-cmd-1.scope";

const granted = ({ answers }: ReturnType<typeof asked>): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

const leaseOf = (desk: Desk, pid = 1): Lease => present(desk.leases().find((lease) => lease.pid === pid), "the lease of the given process");

/** What the first lease of `made` holds after 15 minutes of looks. */
function heldAfterLong(made: MadeDesk): number {
  looks(made, 15 * MINUTE / LOOK_MS);
  return leaseOf(made.desk).jobs;
}

/** `count` looks of the desk of `made`, {@link LOOK_MS} apart, each after `before` is told the time. */
function looks(made: MadeDesk, count: number, before: BeforeLook = () => {}): void {
  for (let look = 0; look < count; look++) lookAfter(made, before);
}

/** One look of the `desk`, {@link LOOK_MS} of its `world` after the last, once `before` is told the time. */
function lookAfter({ desk, world }: MadeDesk, before: BeforeLook): void {
  Object.assign(world, { now: world.now + LOOK_MS });
  before(world.now);
  desk.sweep();
}

/** The looks a whole window takes, the first included. */
const WINDOW_LOOKS = 3 * MINUTE / LOOK_MS + 1;

/** A desk with the lease of `sh all-runtime.sh`, over `ask`, whose scope uses about one core. */
function started(ask: Partial<Ask> = {}): StartedIdle {
  const made = madeUpDesk();
  uses(made.world, { cores: 1.05 });
  const lease = granted(asked(made.desk, { pid: 1, name: "runtime-tests", scope: SCOPE, ...ask }));
  return { ...made, lease };
}

/** The host of `world`, with 1 in 10 of its processors in use, and the scope of the first lease as `over` says. */
function uses(world: MovedWorld, over: Partial<ScopeSample>): void {
  Object.assign(world, { sample: hostSample({ inUse: 0.1, scopes: [scopeSample({ unit: UNIT_A, scope: SCOPE, bytes: GB, ...over })] }) });
}

/** `count` looks of `made`, `before` each, noting in `steps` a change of what the first lease holds, at its time since `from`. */
function steppedLooks(made: MadeDesk, count: number, { from, before, steps }: Stepping): void {
  for (let look = 0; look < count; look++) {
    lookAfter(made, before);
    noteStep(made, from, steps);
  }
}

/** Note in `steps` what the first lease of `desk` holds, when it changed, and when in `world` since `from`. */
function noteStep({ desk, world }: MadeDesk, from: number, steps: Step[]): void {
  if (leaseOf(desk).jobs !== (steps.at(-1)?.[1] ?? 2)) steps.push([world.now - from, leaseOf(desk).jobs]);
}

test("HEY-541: a lease with no named cores, over a scope using about one core, shrinks to that and a margin, and the freed cores go to a waiting command", () => {
  const made = started();
  const { desk, lease } = made;
  const waiting = asked(desk, { pid: 2, name: "sample-suite", jobs: 8, wait: true });
  assert.equal(lease.jobs, 12);
  looks(made, WINDOW_LOOKS - 1);
  assert.deepEqual([leaseOf(desk).jobs, leaseOf(desk).lent, granted(waiting).jobs], [3, 9, 8], "lent after 60 s, and not given back yet (HEY-616)");
  looks(made, 1);
  assert.deepEqual([leaseOf(desk).jobs, leaseOf(desk).lent], [2, undefined]);
});

test("HEY-541: a lease held back by its quota grows 2, 4, 8, 12, not before 60 s of calm and at least 30 s between two steps", () => {
  const made = started();
  const { desk, world } = made;
  looks(made, WINDOW_LOOKS);
  assert.equal(leaseOf(desk).jobs, 2);
  Object.assign(world, { state: { state: "busy", why: "the processors are busy", quiet: 0 } });
  const throttled = () => uses(world, { cores: 1.9, throttledShare: 0.5 });
  looks(made, 24, throttled);
  assert.equal(leaseOf(desk).jobs, 2);
  Object.assign(world, { state: { state: "calm", why: "nothing is stalling", quiet: 0 } });
  const steps: Step[] = [];
  steppedLooks(made, 40, { from: world.now + LOOK_MS, before: throttled, steps });
  assert.deepEqual(steps.map(([, jobs]) => jobs), [4, 8, 12]);
  assert.equal(steps[0][0], MINUTE);
  assert.ok(steps.every(([at], index) => index === 0 || at - steps[index - 1][0] >= 30_000), JSON.stringify(steps));
});

test("HEY-541: a scope that uses nearly all it holds grows too, with no throttled period", () => {
  const made = started();
  looks(made, WINDOW_LOOKS);
  assert.equal(leaseOf(made.desk).jobs, 2);
  looks(made, 20, () => uses(made.world, { cores: 1.6 }));
  assert.ok(leaseOf(made.desk).jobs > 2);
});

test("HEY-541: a use that moves between 0.9 and 1.4 once a minute changes the lease once in 15 minutes, from 12 to 3", () => {
  const made = started();
  const steps: Step[] = [[0, 12]];
  const moving = (now: number) => uses(made.world, { cores: Math.floor(now / MINUTE) % 2 === 0 ? 0.9 : 1.4 });
  steppedLooks(made, 15 * MINUTE / LOOK_MS, { from: 0, before: moving, steps });
  assert.deepEqual(steps.map(([, jobs]) => jobs), [12, 3]);
});

test("HEY-541: a lease that named --jobs keeps its cores, fixed and wide", () => {
  for (const wide of [false, true]) assert.equal(heldAfterLong(started({ jobs: 12, wide })), 12, `wide: ${wide}`);
});

test("HEY-541: a lease gives its cores back on a busy host too, and keeps its memory", () => {
  const made = started();
  Object.assign(made.world, { state: { state: "busy", why: "the processors are busy", quiet: 0 } });
  const memory = [made.lease.memoryBytes, made.lease.allowedBytes];
  looks(made, WINDOW_LOOKS, () => uses(made.world, { cores: 1.05, bytes: 10 * GB }));
  const after = leaseOf(made.desk);
  assert.deepEqual([after.jobs, after.memoryBytes, after.allowedBytes], [2, ...memory]);
});

test("HEY-541: a wide lease of a test run with no --jobs gives back and is not raised to what it started with", () => {
  const made = started({ wide: true });
  assert.ok(present(made.lease.elastic, "the elastic part of the wide lease").startedJobs > 2);
  looks(made, WINDOW_LOOKS + 24);
  assert.equal(leaseOf(made.desk).jobs, 2);
});

test("HEY-541: an elastic lease beside a lease that gives back loses no core to it", () => {
  const made = madeUpDesk();
  uses(made.world, { cores: 1.05 });
  granted(asked(made.desk, { pid: 1, name: "runtime-tests", jobs: undefined, scope: SCOPE }));
  granted(asked(made.desk, { pid: 3, name: "break", jobs: 1, elastic: true, wait: true }));
  made.desk.release(leaseOf(made.desk, 3).id);
  const elastic = granted(asked(made.desk, { pid: 2, name: "copies", elastic: true, minJobs: 1, wait: true }));
  let held = elastic.jobs;
  looks(made, WINDOW_LOOKS + 12, () => {
    held = Math.min(held, leaseOf(made.desk, 2)?.jobs ?? held);
  });
  assert.equal(held, elastic.jobs);
});

test("HEY-541: a lease put back after a restart has its first cores again, and gives them back a window later", () => {
  const first = started();
  looks(first, WINDOW_LOOKS);
  const made = madeUpDesk();
  uses(made.world, { cores: 1.05 });
  const { name, jobs, memoryBytes, at, scope } = first.lease;
  assert.ok(made.desk.hold({ pid: 1, name, jobs, memoryBytes, at, scope: present(scope, "the scope of the first lease") }).ok);
  looks(made, WINDOW_LOOKS - 1);
  assert.equal(fullJobs(leaseOf(made.desk)), 12, "lent, and not given back yet (HEY-616)");
  looks(made, 1);
  assert.equal(leaseOf(made.desk).lent, undefined);
  assert.equal(leaseOf(made.desk).jobs, 2);
});

test("HEY-541: the log says when a lease gives cores back and when it grows again", () => {
  const made = started();
  looks(made, WINDOW_LOOKS);
  looks(made, 8, () => uses(made.world, { cores: 2 }));
  assert.deepEqual(made.world.logged.filter((line) => /gave back|grow/.test(line)), [
    "jobserver: runtime-tests (HEY-1) gave back 10 of its 12 cores: it used at most 1.1 in 3 min and named no --jobs",
    "jobserver: runtime-tests (HEY-1) is busy on its 2 cores: it may grow to 4 again",
  ]);
});
