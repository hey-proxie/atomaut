/** HEY-467: the desk gives a command what was learnt of it, and learns from a stop */
import assert from "node:assert/strict";
import { test } from "node:test";

import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";

const granted = ({ answers }: ReturnType<typeof asked>) => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

const LEARNT = "o/r:.:0123456789abcdef";

test("HEY-467: an ask with an unknown command and an unknown name is given 1 GB a job", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "command:o/r:.:ffffffffffffffff": [{ memoryBytes: 9 * GB, cores: 1, at: 0 }] };
  const lease = granted(asked(desk, { pid: 1, jobs: 1, command: LEARNT }));
  assert.deepEqual([lease.memoryBytes, lease.command], [GB, LEARNT]);
});

test("HEY-467: an ask that says no command is served by the history of its name", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:suite": [{ memoryBytes: 5 * GB, cores: 1, at: 0 }], [`command:${LEARNT}`]: [{ memoryBytes: 9 * GB, cores: 1, at: 0 }] };
  assert.equal(granted(asked(desk, { pid: 1, jobs: 1 })).memoryBytes, 6 * GB);
});

test("HEY-467: a learnt total is held to the most the host could ever give, so it is never waited for for ever", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { [`command:${LEARNT}`]: [{ memoryBytes: 500 * GB, cores: 1, at: 0 }] };
  asked(desk, { pid: 2, jobs: 1, memoryBytes: GB });
  asked(desk, { pid: 1, command: LEARNT, wait: true });
  assert.match(desk.waiting()[0]!.reason, /needs about [23]\d\.\d GB/);
});

test("HEY-467: the lease keeps its command through a hold, and through an elastic share after a restart", () => {
  const { desk } = madeUpDesk();
  const held = desk.hold({ pid: 1, name: "a", command: LEARNT, jobs: 1, memoryBytes: GB, at: 0 });
  assert.equal(held.ok && held.lease.command, LEARNT);
  desk.share({ pid: 2, name: "b", command: LEARNT, at: 0, startedJobs: 1, perJobBytes: GB, running: 1 });
  assert.deepEqual(desk.leases().map((lease) => lease.command), [LEARNT, LEARNT]);
});

test("HEY-467: a stop records the cap under the name and the command, says so on the run's log, and answers the next figure", () => {
  const { desk, world } = madeUpDesk();
  const lease = granted(asked(desk, { pid: 1, name: "sw", command: LEARNT, scope: "s.scope", jobs: 1 }));
  world.now = lease.at + 38_000;
  const answer = desk.stopped({ pid: 1, scope: "s.scope", peakBytes: 3 * GB, capBytes: 3 * GB });
  assert.ok(answer.ok);
  assert.deepEqual([answer.nextBytes, answer.isMost], [Math.ceil(3 * GB * 1.2), false]);
  assert.deepEqual(Object.keys(world.peaks), ["cmd:sw", `command:${LEARNT}`]);
  assert.deepEqual(world.stopped, [[UNIT_A, { kind: "command-stopped", command: "sw", pid: 1, resource: "memory", heldMs: 38_000, figure: "3.0 GB" }]]);
  assert.deepEqual(desk.stopped({ pid: 1, scope: "other.scope", peakBytes: GB, capBytes: GB }), { ok: false, reason: "no lease of process 1" });
});

test("HEY-467: a learnt total past the free memory cuts the cores by the same share, so a full pool is not started in part of it", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 8 * GB + FLOOR });
  world.peaks = { [`command:${LEARNT}`]: [{ memoryBytes: 10 * GB, cores: 1, at: 0 }] };
  const lease = granted(asked(desk, { pid: 1, command: LEARNT }));
  assert.deepEqual([lease.jobs, lease.memoryBytes], [6, 6 * GB]);
});

test("HEY-467: the peak of a stop is the cap, at the time of the stop, with the most jobs the lease held", () => {
  const { desk, world } = madeUpDesk();
  granted(asked(desk, { pid: 1, scope: "s.scope", jobs: 3 }));
  world.now = 5000;
  desk.stopped({ pid: 1, scope: "s.scope", peakBytes: 5 * GB, capBytes: 5 * GB });
  assert.deepEqual(world.peaks["cmd:suite"], [{ memoryBytes: 5 * GB, cores: 0, at: 5000, jobs: 3 }]);
});

test("HEY-467: after a stop the same ask is allowed: per job for one that named jobs, elastic or not, and the whole total for a single or a learnt one", () => {
  const shapes = [{ jobs: 3 }, { jobs: 3, elastic: true }, { single: true }, { command: LEARNT }];
  const next = shapes.map((shape) => {
    const { desk } = madeUpDesk();
    granted(asked(desk, { pid: 1, scope: "s.scope", ...shape }));
    const answer = desk.stopped({ pid: 1, scope: "s.scope", peakBytes: 6 * GB, capBytes: 6 * GB });
    return answer.ok && answer.nextBytes;
  });
  const whole = Math.ceil(6 * GB * 1.2);
  const perJob = Math.ceil(2 * GB * 1.2) * 3;
  assert.deepEqual(next, [perJob, perJob, whole, whole]);
});

test("HEY-467: a learnt total leaves a command every free core when it fits, and one when hardly any of it does", () => {
  const cores = [{ availableBytes: 400 * GB, totalBytes: 512 * GB, total: 1 }, { availableBytes: FLOOR + 2 * GB, totalBytes: 32 * GB, total: 200 }].map(({ total, ...memory }) => {
    const { desk, world } = madeUpDesk();
    world.sample = hostSample(memory);
    world.peaks = { [`command:${LEARNT}`]: [{ memoryBytes: total * GB, cores: 1, at: 0 }] };
    return granted(asked(desk, { pid: 1, command: LEARNT })).jobs;
  });
  assert.deepEqual(cores, [12, 1]);
});
