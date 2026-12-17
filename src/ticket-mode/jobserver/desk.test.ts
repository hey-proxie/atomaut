// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the desk is in memory
/** HEY-143: leases are given when they fit, waited for when they do not, and taken back when their holder is done or gone */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { DETACHED_IDLE_MS } from "./desk.ts";
import { asked, madeUpDesk, UNIT_A } from "./desk.test.support.ts";

const PRESSED = { state: "pressure", why: "memory some 12.0%", quiet: 0 } as const;

const granted = ({ answers }: ReturnType<typeof asked>) => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

test("HEY-143: a lease is the caller's run's, with the jobs and memory it names", () => {
  const { desk } = madeUpDesk();
  const lease = granted(asked(desk, { pid: 1, jobs: 4, memoryBytes: 2 * GB }));
  assert.deepEqual([lease.id, lease.unit, lease.name, lease.jobs, lease.memoryBytes, lease.at], ["lease-1", UNIT_A, "suite", 4, 2 * GB, 1000]);
  assert.deepEqual(desk.leases(), [lease]);
});

test("HEY-143: a lease that names no amounts is given the budget's jobs, and a gigabyte a job", () => {
  const { desk } = madeUpDesk();
  const lease = granted(asked(desk, { pid: 1 }));
  assert.deepEqual([lease.jobs, lease.memoryBytes], [12, 12 * GB]);
});

test("HEY-143: a command with a history is given its learnt peak", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:suite": [{ memoryBytes: 5 * GB, cores: 4, at: 0 }] };
  assert.equal(granted(asked(desk, { pid: 1, jobs: 2 })).memoryBytes, 6 * GB);
});

test("HEY-143: a learnt peak past what is free is cut to it while nobody else holds a lease, and is waited for otherwise", () => {
  const { desk, world } = madeUpDesk();
  world.peaks = { "cmd:suite": [{ memoryBytes: 26 * GB, cores: 4, at: 0 }] };
  assert.equal(granted(asked(desk, { pid: 1, jobs: 2 })).memoryBytes, 22 * GB);
  const second = asked(desk, { pid: 2, jobs: 1 });
  assert.equal(second.answers[0]!.ok, false);
  assert.deepEqual(desk.leases().length, 1);
});

test("HEY-143: a command with no history that asks for jobs waits for a gigabyte a job; one that asks for none takes what is free", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 10 * GB });
  granted(asked(desk, { pid: 2, jobs: 1, memoryBytes: 4 * GB }));
  assert.deepEqual(asked(desk, { pid: 1, jobs: 8 }).answers, [{ ok: false, reason: "waits for memory: needs about 8.0 GB, 4.0 GB free" }]);
  assert.equal(granted(asked(desk, { pid: 1 })).memoryBytes, 4 * GB);
});

test("HEY-143: under pressure nothing is granted: a request is refused, or waits and is given when it passes", () => {
  const { desk, world } = madeUpDesk();
  world.state = PRESSED;
  assert.deepEqual(asked(desk, { pid: 1, jobs: 1 }).answers, [{ ok: false, reason: "waits while the host is under pressure (memory some 12.0%)" }]);
  const waiting = asked(desk, { pid: 1, jobs: 1, wait: true });
  assert.deepEqual(waiting.answers, [{ ok: false, waiting: true, reason: "waits while the host is under pressure (memory some 12.0%)" }]);
  desk.sweep();
  assert.equal(desk.leases().length, 0);
  world.state = { state: "calm", why: "", quiet: 0 };
  desk.sweep();
  assert.equal(granted(waiting).jobs, 1);
});

test("HEY-143: a request that waits for CPU is given when another is released", () => {
  const { desk } = madeUpDesk();
  const first = granted(asked(desk, { pid: 1, jobs: 12, memoryBytes: GB }));
  const second = asked(desk, { pid: 2, jobs: 4, memoryBytes: GB, wait: true });
  assert.equal(second.answers.length, 1);
  assert.equal(desk.release(first.id), true);
  assert.equal(granted(second).jobs, 4);
  assert.equal(desk.release(first.id), false);
});

test("HEY-143: a request that was withdrawn is given nothing", () => {
  const { desk } = madeUpDesk();
  const first = granted(asked(desk, { pid: 1, jobs: 12, memoryBytes: GB }));
  const second = asked(desk, { pid: 2, jobs: 4, memoryBytes: GB, wait: true });
  second.withdraw();
  desk.release(first.id);
  assert.equal(second.answers.length, 1);
  assert.equal(desk.leases().length, 0);
});

test("HEY-143: what the host could never give is refused even when asked to wait", () => {
  const { desk } = madeUpDesk();
  assert.deepEqual(asked(desk, { pid: 9, jobs: 64, wait: true }).answers, [{ ok: false, reason: "asks for 64 jobs, and a shell can be given at most 14: the host has 16 cores and 2 are kept for short work" }]);
  assert.match(JSON.stringify(asked(desk, { pid: 1, jobs: 14, wait: true }).answers), /a run can be given at most 13/);
});

test("HEY-143: a lease ends when its process is gone at a sweep", () => {
  const { desk, world } = madeUpDesk();
  granted(asked(desk, { pid: 1, jobs: 1 }));
  desk.sweep();
  assert.equal(desk.leases().length, 1);
  world.dead.add(1);
  desk.sweep();
  assert.equal(desk.leases().length, 0);
});

test("HEY-143: a detached lease of a run outlives its process and ends with the run's last scope", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ scopes: [scopeSample({ unit: UNIT_A, scope: `${UNIT_A}-1.scope`, bytes: GB })] });
  granted(asked(desk, { pid: 1, jobs: 1, detached: true }));
  world.dead.add(1);
  desk.sweep();
  assert.equal(desk.leases().length, 1);
  world.sample = { at: 0, unavailable: "no PSI", cores: 16, freeBytes: GB };
  desk.sweep();
  assert.equal(desk.leases().length, 1);
  world.sample = hostSample();
  desk.sweep();
  assert.equal(desk.leases().length, 0);
});

test("HEY-143: a detached lease of a person's shell ends after an hour with no heartbeat", () => {
  const { desk, world } = madeUpDesk();
  const { id } = granted(asked(desk, { pid: 9, jobs: 1, detached: true }));
  world.dead.add(9);
  world.now += DETACHED_IDLE_MS - 1;
  desk.sweep();
  assert.equal(desk.heartbeat(id), true);
  world.now += DETACHED_IDLE_MS - 1;
  desk.sweep();
  assert.equal(desk.leases().length, 1);
  world.now += 1;
  desk.sweep();
  assert.equal(desk.leases().length, 0);
  assert.equal(desk.heartbeat(id), false);
});

test("HEY-143: the budget of a process is its run's, and a session that names none sees what a person's shell would", () => {
  const { desk, world } = madeUpDesk();
  world.state = { state: "busy", why: "load", quiet: 0 };
  granted(asked(desk, { pid: 1, jobs: 2, memoryBytes: GB }));
  assert.equal(desk.budget(1).jobs, 10);
  assert.equal(desk.budget(2).jobs, 5);
  assert.equal(desk.budget(null).jobs, 5);
});

test("HEY-156: a greedy budget run on a calm host leaves 2 cores and 2 GB, and a second asker of one job is granted", () => {
  const { desk, world } = madeUpDesk();
  const greedy = granted(asked(desk, { pid: 1 }));
  assert.deepEqual([greedy.jobs, greedy.memoryBytes], [12, 12 * GB]);
  const reserve = 16 - world.runs - greedy.jobs;
  assert.equal(reserve, 2);
  const second = granted(asked(desk, { pid: 2, jobs: 1, memoryBytes: GB }));
  assert.deepEqual([second.jobs, second.unit], [1, "agent-org-run-HEY_2"]);
  assert.match(JSON.stringify(asked(desk, { pid: 1, jobs: 1 }).answers), /waits for CPU/);
});
