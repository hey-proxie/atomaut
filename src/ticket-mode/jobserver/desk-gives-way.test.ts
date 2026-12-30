/** HEY-523: the commands of a ticket the board queued itself get their cores after the others' */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { GB, hostSample } from "../host-pressure/samples.test.support.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { asked, madeUpDesk, UNIT_A, UNIT_B } from "./desk.test.support.ts";
import type { AskedDesk, MadeDesk } from "./desk.test.support.types.ts";
import type { GrownLease, PersonsShare } from "./desk-gives-way.test.types.ts";
import type { Answer, Lease } from "./index.types.ts";
import { isFilledUnit } from "./waiting/gives-way.ts";
import { PASSED_OVER_MS,SHORT_OF_MEMORY_LIMIT_MS } from "./waiting/reservation.ts";

/** Process 1 is in the filled run, process 2 in a person's, and process 3 is a person's shell. */
const FILLED = 1;
const PERSON = 2;
const SHELL = 3;

const granted = ({ answers }: AskedDesk): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};
const isWaiting = ({ answers }: AskedDesk): boolean => answers.length === 1 && answers[0].ok === false;

test("HEY-523: a filled ticket's command gets free cores only after a waiting command of a person's ticket", () => {
  const { desk } = withFilled();
  const blocker = granted(asked(desk, { pid: SHELL, name: "blocker", jobs: 12 }));
  const filled = asked(desk, { pid: FILLED, name: "filled", jobs: 10, minJobs: 10, wait: true });
  const person = asked(desk, { pid: PERSON, name: "person", jobs: 10, minJobs: 10, wait: true });
  assert.ok(isWaiting(filled) && isWaiting(person));
  desk.release(blocker.id);
  assert.equal(granted(person).jobs, 10);
  assert.ok(isWaiting(filled), "only one of the two fits, and it is the person's");
});

test("HEY-523: a new filled ask that would fit waits while a person's ask waits, and says behind which", () => {
  const { desk } = withFilled();
  granted(asked(desk, { pid: SHELL, name: "blocker", jobs: 10 }));
  assert.ok(isWaiting(asked(desk, { pid: PERSON, name: "person", jobs: 10, minJobs: 10, wait: true })));
  const filled = asked(desk, { pid: FILLED, name: "filled", jobs: 1, wait: true });
  assert.ok(isWaiting(filled));
  assert.match(JSON.stringify(filled.answers), new RegExp(String.raw`waits behind person \(${UNIT_B}\), which asked 0 min ago`));
  desk.serve();
  assert.ok(isWaiting(filled), "it still waits at the next pass");
});

test("HEY-523: a filled run that holds a lease is served its second ask while a person waits", () => {
  const { desk } = withFilled();
  granted(asked(desk, { pid: FILLED, name: "first", jobs: 10 }));
  assert.ok(isWaiting(asked(desk, { pid: PERSON, name: "person", jobs: 10, minJobs: 10, wait: true })));
  granted(asked(desk, { pid: FILLED, name: "second", jobs: 1, wait: true }));
});

test("HEY-523: a filled run's second ask is served while a 14-job ask of a person waits for the cores its first holds", () => {
  const { desk, world } = withFilled();
  Object.assign(world, { runs: 0 });
  granted(asked(desk, { pid: FILLED, name: "first", jobs: 1 }));
  const person = asked(desk, { pid: SHELL, name: "person", jobs: 14, minJobs: 14, wait: true });
  assert.ok(isWaiting(person));
  granted(asked(desk, { pid: FILLED, name: "second", jobs: 1, wait: true }));
});

test("HEY-523: cores kept for a filled ask that waited long do not hold a person's ask", () => {
  const { desk, world } = withFilled();
  granted(asked(desk, { pid: SHELL, name: "blocker", jobs: 6 }));
  const filled = asked(desk, { pid: FILLED, name: "filled", jobs: 12, minJobs: 12, wait: true });
  world.now += PASSED_OVER_MS;
  assert.equal(desk.waiting()[0].reserved, true);
  const person = asked(desk, { pid: PERSON, name: "person", jobs: 4 });
  assert.equal(granted(person).passed, undefined);
  assert.ok(isWaiting(filled));
});

test("HEY-523: a filled run's elastic lease does not grow while a person's ask waits", () => {
  const { lease, jobs } = grownElastic(withFilled(), FILLED);
  assert.ok(jobs > lease.jobs, "it grows while nobody waits");
  const made = withFilled();
  const held = freedElastic(made, FILLED);
  assert.ok(isWaiting(asked(made.desk, { pid: PERSON, name: "person", jobs: 13, minJobs: 13, wait: true })));
  assert.equal(shareOf(made, held), held.jobs);
  const answer = made.desk.share({ pid: FILLED, name: "check", at: held.at, startedJobs: present(held.elastic, "the elastic part of the held lease").startedJobs, perJobBytes: present(held.elastic, "the elastic part of the held lease").perJobBytes, running: held.jobs });
  assert.match(JSON.stringify(answer), /so this one does not grow/);
});

test("HEY-523: a person's elastic lease gives no core to a filled ask that waits", () => {
  const filled = personsShareBeside(FILLED);
  assert.equal(filled.told, filled.had);
  const shell = personsShareBeside(SHELL);
  assert.ok(shell.told < shell.had, "it does give to another person's");
});

test("HEY-523: a person's ask that cannot start while the runs last holds no filled ask", () => {
  const { desk, world } = withFilled();
  Object.assign(world, { runs: 1 });
  assert.ok(isWaiting(asked(desk, { pid: SHELL, name: "blocker", jobs: 14, minJobs: 14, wait: true })));
  granted(asked(desk, { pid: FILLED, name: "filled", jobs: 1, wait: true }));
});

test("HEY-523: a person's ask short of memory for ten minutes holds no filled ask any more", () => {
  const { desk, world } = withFilled();
  granted(asked(desk, { pid: SHELL, name: "blocker", jobs: 1 }));
  assert.ok(isWaiting(asked(desk, { pid: PERSON, name: "person", jobs: 1, memoryBytes: 26 * GB, wait: true })));
  const filled = asked(desk, { pid: FILLED, name: "filled", jobs: 1, wait: true });
  assert.ok(isWaiting(filled));
  world.now += SHORT_OF_MEMORY_LIMIT_MS;
  desk.serve();
  granted(filled);
});

test("HEY-523: a filled run's parked lease is booked again before a person's ask", () => {
  const { desk, world } = withFilled();
  granted(asked(desk, { pid: FILLED, name: "check", jobs: 8 }));
  desk.park(FILLED, {});
  const blocker = granted(asked(desk, { pid: SHELL, name: "blocker", jobs: 10 }));
  assert.ok(isWaiting(asked(desk, { pid: PERSON, name: "person", jobs: 12, minJobs: 12, wait: true })));
  world.now += PASSED_OVER_MS;
  const answers: Answer[] = [];
  desk.resume(FILLED, (answer) => void answers.push(answer));
  desk.release(blocker.id);
  assert.equal(granted({ answers, withdraw: () => {} }).jobs, 8);
});

test("HEY-523: what a filled run's lease gives back to the same run is listed", () => {
  const { desk, world } = withFilled();
  granted(asked(desk, { pid: FILLED, name: "check", jobs: 12, minJobs: 1, elastic: true }));
  assert.ok(isWaiting(asked(desk, { pid: FILLED, name: "second", jobs: 8, minJobs: 8, wait: true })));
  world.now += 61_000;
  assert.deepEqual(desk.givingBack().map(({ name }) => name), ["check"]);
});

test("HEY-523: a filled run's elastic lease gives back what it was lent to a person's ask", () => assertLentIsReturnedTo(PERSON));

test("HEY-523: a filled run's elastic lease gives back what it was lent to an ask of its own run", () => assertLentIsReturnedTo(FILLED));

/** What a grown elastic lease of the filled run is told once a person's ask waits, with the asks of the processes `others` for 3 jobs beside it. */
function toldBesidePerson(others: readonly number[]): number {
  const made = withFilled();
  Object.assign(made.world, { filled: [UNIT_A, UNIT_B] });
  const { lease, jobs } = grownElastic(made, FILLED);
  assert.ok(isWaiting(asked(made.desk, { pid: SHELL, name: "person", jobs: 6, minJobs: 6, wait: true })));
  for (const pid of others) assert.ok(isWaiting(asked(made.desk, { pid, name: "held", jobs: 3, minJobs: 3, wait: true })));
  return shareOf(made, { ...lease, jobs });
}

test("HEY-523: a filled ask that is held back takes no core from a filled run's elastic lease", () => {
  assert.equal(toldBesidePerson([PERSON]), toldBesidePerson([]));
});

/** Assert that a grown elastic lease of the filled run is told fewer jobs once an ask of the process `waiting` waits. */
function assertLentIsReturnedTo(waiting: number): void {
  const made = withFilled();
  const { lease, jobs } = grownElastic(made, FILLED);
  assert.ok(isWaiting(asked(made.desk, { pid: waiting, name: "other", jobs: 8, minJobs: 8, wait: true })));
  assert.ok(shareOf(made, { ...lease, jobs }) < jobs);
}

test("HEY-523: a person's ask short of cores for longer than ten minutes still holds a filled ask", () => {
  const { desk, world } = withFilled();
  granted(asked(desk, { pid: SHELL, name: "blocker", jobs: 8 }));
  assert.ok(isWaiting(asked(desk, { pid: PERSON, name: "person", jobs: 10, minJobs: 10, wait: true })));
  world.now += SHORT_OF_MEMORY_LIMIT_MS;
  assert.ok(isWaiting(asked(desk, { pid: FILLED, name: "filled", jobs: 1, wait: true })));
});

test("HEY-523: a person's elastic lease gives no core to a filled run's elastic lease that joins it", () => {
  const made = withFilled();
  const { lease, jobs } = grownElastic(made, PERSON);
  granted(asked(made.desk, { pid: FILLED, name: "joins", jobs: 12, elastic: true }));
  assert.equal(shareOf(made, { ...lease, jobs }), jobs);
});

test("HEY-523: a filled run's elastic lease gives a person's what it can use, not an even half", () => {
  const made = withFilled();
  const { lease, jobs } = grownElastic(made, FILLED);
  granted(asked(made.desk, { pid: PERSON, name: "joins", jobs: 12, elastic: true }));
  assert.ok(shareOf(made, { ...lease, jobs }) <= 2);
});

test("HEY-523: on a busy host a person's elastic lease is not cut for the filled runs that hold leases", () => {
  assert.equal(toldOnBusyHost([FILLED, 4]), toldOnBusyHost([]));
});

/** What an elastic lease of the person's run that holds every free core is told on a busy host, beside a lease of one job of each of the `filled` processes. */
function toldOnBusyHost(filled: readonly number[]): number {
  const made = withFilled();
  Object.assign(made.world, { filled: [UNIT_A, "agent-org-run-HEY_4"], units: { ...made.world.units, 4: "agent-org-run-HEY_4" } });
  const lease = granted(asked(made.desk, { pid: PERSON, name: "check", jobs: 14, elastic: true }));
  for (const pid of filled) granted(asked(made.desk, { pid, name: "beside", jobs: 1 }));
  Object.assign(made.world, { state: { state: "busy", why: "load", quiet: 0 } });
  return shareOf(made, lease);
}

/** The names of the leases listed as holding far less than they could, on the free host of `made`. */
const smallNames = (made: MadeDesk): string[] => made.desk.small().map(({ name }) => name);

test("HEY-523: a filled run's elastic lease is not listed as small while it may not grow", () => {
  const made = withFilled();
  const blocker = granted(asked(made.desk, { pid: SHELL, name: "blocker", jobs: 12 }));
  granted(asked(made.desk, { pid: FILLED, name: "filled", jobs: 12, elastic: true }));
  granted(asked(made.desk, { pid: PERSON, name: "person", jobs: 1 }));
  Object.assign(made.world.units, { 4: UNIT_A });
  made.desk.hold({ pid: 4, name: "fixed", jobs: 1, memoryBytes: GB, at: 0 });
  made.desk.release(blocker.id);
  made.desk.sweep();
  made.world.now += 3_600_000;
  made.desk.sweep();
  assert.ok(smallNames(made).includes("filled"), "it is listed while nobody waits");
  assert.ok(isWaiting(asked(made.desk, { pid: SHELL, name: "wide", jobs: 13, minJobs: 13, wait: true })));
  assert.ok(!smallNames(made).includes("filled"));
  assert.ok(smallNames(made).includes("fixed"), "a fixed lease grows at no ask, so it stays listed");
});

/** What a grown elastic lease of the person's run is told once an ask of the process `waiting` waits for the cores it was lent, and what it had. */
function personsShareBeside(waiting: number): PersonsShare {
  const made = withFilled();
  const { lease, jobs } = grownElastic(made, PERSON);
  assert.ok(isWaiting(asked(made.desk, { pid: waiting, name: "other", jobs: 8, minJobs: 8, wait: true })));
  return { had: jobs, told: shareOf(made, lease) };
}

/** A calm host of 16 cores and 2 runs, where the run of process 1 is filled. */
function withFilled(): MadeDesk {
  const made = madeUpDesk();
  Object.assign(made.world, { filled: [UNIT_A], sample: hostSample({ cores: 16 }) });
  return made;
}

/** An elastic lease of the process `pid` on the host of `made`, grown to what it is told. */
function grownElastic(made: MadeDesk, pid: number): GrownLease {
  const lease = freedElastic(made, pid);
  return { lease, jobs: shareOf(made, lease) };
}

/** An elastic lease, on the desk of `made`, of the process `pid` that started on the few cores a blocker left, on a host since settled and free. */
function freedElastic(made: MadeDesk, pid: number): Lease {
  const { desk, world } = made;
  const blocker = granted(asked(desk, { pid: SHELL, name: "blocker", jobs: 10 }));
  const lease = granted(asked(desk, { pid, name: "check", jobs: 12, elastic: true }));
  desk.release(blocker.id);
  desk.sweep();
  Object.assign(world, { now: world.now + 600_000 });
  desk.sweep();
  return lease;
}

/** The jobs the elastic `lease` of the desk of `made` is told it may have under way, with as many running as it holds. */
function shareOf(made: MadeDesk, lease: Lease): number {
  const { pid, name, at, jobs, elastic } = lease;
  const answer = made.desk.share({ pid, name, at, startedJobs: present(elastic, "the elastic part of the given lease").startedJobs, perJobBytes: present(elastic, "the elastic part of the given lease").perJobBytes, running: jobs });
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.jobs;
}

const entryOf = (key: string): Entry => ({ ticket: { key }, phase: "running" }) as unknown as Entry;
const queuedAs = (mark: object) => [{ at: 1, kind: "queued", ...mark }];

test("HEY-523: the run of a filled ticket is filled; a person's run, a shell and an unknown unit are not", () => {
  const queue = { entries: [entryOf("HEY-1"), entryOf("HEY-2")], runLog: { "HEY-1": queuedAs({ by: "board", reason: "idle-fill" }), "HEY-2": queuedAs({}) } } as unknown as Queue;
  const units = [runUnitName("HEY-1"), runUnitName("HEY-2"), runUnitName("HEY-3"), null];
  assert.deepEqual(units.map((unit) => isFilledUnit(queue, unit)), [true, false, false, false]);
});
