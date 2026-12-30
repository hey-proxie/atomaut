/** HEY-552: a suite is booked and limited by its workers, as any test run (HEY-560), never its command's learnt total times its cores, and no core is kept for a run that is short of memory. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { FLOOR, GB } from "../host-pressure/samples.test.support.ts";
import { ADDED_WORKER_BYTES } from "./booking/worker-memory.ts";
import { asked, madeUpDesk } from "./desk.test.support.ts";
import type { AskedDesk, MadeDesk } from "./desk.test.support.types.ts";
import type { Lease } from "./index.types.ts";
import { isHelpedByCores } from "./waiting/waiting.ts";

/** What the desk keeps back of the memory available, past its floor. */
const RESERVE_GB = 2 * GB;

/** A desk whose host has `free` bytes above its floor, and whose `check` was measured three times at 4.4 GB with 1 job. */
function learnt(free: number): MadeDesk {
  const made = madeUpDesk();
  const sample = { ...made.world.sample, totalBytes: 64 * GB, availableBytes: FLOOR + free } as typeof made.world.sample;
  const peak = { at: 0, memoryBytes: 4.4 * GB, cores: 1, jobs: 1 };
  const { world } = made;
  Object.assign(world, { sample, peaks: { "cmd:check": [peak, peak, peak] } });
  return made;
}

/** Ask at the desk of `made`, of the process `pid`, for the suite `check` of `jobs` cores, as a `budget run` does. */
function check(made: MadeDesk, pid: number, jobs: number): AskedDesk {
  const { units } = made.world;
  units[pid] ??= `agent-org-run-HEY_${pid}`;
  return asked(made.desk, { pid, name: "check", suite: true, wide: true, wait: true, capsApart: true, jobs });
}

const leaseOf = (made: MadeDesk, pid: number): Lease => present(made.desk.leases().find((lease) => lease.pid === pid), `the lease of ${pid}`);

for (const jobs of [3, 5, 8]) {
  test(`a suite of ${jobs} cores whose 1-job runs peaked at 4.4 GB is booked that peak with its margin and 256 MB for each added worker, and limited to it`, () => {
    const made = learnt(40 * GB);
    check(made, 1, jobs);
    const { memoryBytes, allowedBytes = memoryBytes, isLimitBooked } = leaseOf(made, 1);
    const booked = Math.ceil(4.4 * GB * 1.2 + (jobs - 1) * ADDED_WORKER_BYTES);
    assert.deepEqual([memoryBytes, allowedBytes, isLimitBooked], [booked, booked, true]);
  });
}

test("with 11 GB on offer the second of two such suites starts only when more memory is free", () => {
  const made = learnt(RESERVE_GB + 11 * GB);
  check(made, 1, 6);
  check(made, 2, 6);
  made.desk.sweep();
  assert.deepEqual(made.desk.leases().map(({ pid }) => pid), [1]);
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + RESERVE_GB + 14 * GB } as typeof made.world.sample;
  made.desk.sweep();
  assert.deepEqual(made.desk.leases().map(({ pid }) => pid), [1, 2]);
});

test("no core is kept for a run that is short of memory, though memory would come free, and none is held back from what runs for it", () => {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 9.6 * GB } as typeof made.world.sample;
  asked(made.desk, { pid: 2, jobs: 2, memoryBytes: 3 * GB });
  asked(made.desk, { pid: 3, jobs: 3, minJobs: 3, memoryBytes: 6.9 * GB, wait: true });
  made.world.now += 240_000;
  made.desk.sweep();
  const waiting = present(made.desk.waiting()[0], "the ask that waits");
  assert.equal(waiting.reserved, undefined);
  assert.equal(isHelpedByCores(waiting), false);
  assert.equal(asked(made.desk, { pid: 5, jobs: 10, memoryBytes: GB, wait: true }).answers[0]?.ok, true);
});

test("the desk says a run is short of memory when its wait names something else first", () => {
  const made = madeUpDesk();
  made.world.sample = { ...made.world.sample, availableBytes: FLOOR + 6 * GB } as typeof made.world.sample;
  Object.assign(made.world, { state: { state: "pressure", why: "made up", quiet: 0 } });
  asked(made.desk, { pid: 3, jobs: 3, minJobs: 3, memoryBytes: 6.9 * GB, wait: true });
  const waiting = present(made.desk.waiting()[0], "the ask that waits");
  assert.match(waiting.reason, /under pressure/);
  assert.equal(waiting.shortOfMemory, true);
});

test("a run short of memory whose words name the cores is still not one that cores would help", () => {
  assert.equal(isHelpedByCores({ reason: "waits for CPU: asks for 3 jobs, 0 free", shortOfMemory: true }), false);
  assert.equal(isHelpedByCores({ reason: "waits for CPU: asks for 3 jobs, 0 free" }), true);
});
