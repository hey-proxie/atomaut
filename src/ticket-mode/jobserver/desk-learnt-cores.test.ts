/** HEY-581: the desk books an ask that named no cores at what its command was seen to use, and keeps what the command is told */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { commandKey } from "../host-pressure/resource-use/peaks.ts";
import type { Peak, Peaks } from "../host-pressure/resource-use/peaks.types.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import { fullJobs } from "./booking/ledger.ts";
import { asked, madeUpDesk } from "./desk.test.support.ts";
import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Desk } from "./desk.ts";
import type { ParkedAsk, StartedDesk } from "./desk-learnt-cores.test.types.ts";
import type { Ask, Lease } from "./index.types.ts";

const SCOPE = "agent-org-run-HEY_1-cmd-1.scope";
const NAME = "check-changed";

const granted = ({ answers }: ReturnType<typeof asked>): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

const leaseOf = (desk: Desk): Lease => present(desk.leases().find((lease) => lease.pid === 1), "the lease of process 1");

/** The ask of a caller that named no cores, with `over`. */
const ask = (over: Partial<Ask> = {}): Partial<Ask> & Pick<Ask, "pid"> => ({ pid: 1, name: NAME, scope: SCOPE, learnCores: true, capsApart: true, wait: true, ...over });

const started = (cores: number | null, over: Partial<Ask> = {}): StartedDesk => {
  const made = deskOf(cores);
  return { ...made, lease: granted(asked(made.desk, ask(over))) };
};

/** A desk whose command was seen to use `cores`; with null, one that knows its memory and no cores. */
function deskOf(cores: number | null): MadeDesk {
  const made = madeUpDesk();
  made.world.peaks = history(cores);
  return made;
}

/** A history of `NAME` whose runs each used `cores` of 11, or say nothing of their cores. */
function history(cores: number | null): Peaks {
  const peak: Peak = { memoryBytes: GB, cores: cores ?? 1, at: 0, jobs: 4, ...(cores !== null && { busiest: { cores, of: 11 } }) };
  return { [commandKey(NAME)]: [peak, peak, peak] };
}

test("HEY-581: a fixed ask books the learnt cores, and keeps the memory and the workers it would have had", () => {
  const { lease: without } = started(null);
  const { lease } = started(2.6);
  assert.deepEqual([lease.jobs, lease.memoryBytes, lease.allowedBytes, lease.elastic?.workers, lease.mostJobs], [4, without.memoryBytes, without.allowedBytes, without.jobs, without.jobs]);
  assert.deepEqual([lease.elastic?.startedJobs, lease.elastic?.most, lease.coresUsed?.wasFixed], [without.jobs, 4, true]);
  assert.deepEqual(lease.learnt, { had: without.jobs, used: 2.6, runs: 3 });
});

test("HEY-581: a wide ask books the learnt cores, and keeps the memory and the workers it would have had", () => {
  const { lease: without } = started(null, { wide: true });
  const { lease } = started(2.6, { wide: true });
  assert.deepEqual([lease.jobs, lease.memoryBytes, lease.elastic?.workers, lease.mostJobs], [4, without.memoryBytes, without.elastic?.workers, without.mostJobs]);
  assert.deepEqual([lease.elastic?.startedJobs, lease.elastic?.most, lease.coresUsed], [4, 4, undefined]);
});

test("HEY-581: a suite's ask books no fewer than its 3 cores", () => {
  assert.equal(started(0.5, { suite: true, wide: true }).lease.jobs, 3);
});

test("HEY-581: an ask books no fewer than its --min-jobs, and no more than is free", () => {
  assert.equal(started(1, { minJobs: 5 }).lease.jobs, 5);
  const { lease: without } = started(null);
  const { lease } = started(30);
  assert.deepEqual([lease.jobs, lease.learnt, lease.elastic], [without.jobs, undefined, undefined]);
});

test("HEY-581: an ask with no flag of its client, no scope, its own jobs, one process or an elastic one is booked as before", () => {
  const { lease: without } = started(null);
  for (const over of [{ learnCores: false }, { scope: undefined }]) assert.equal(started(1, over).lease.jobs, without.jobs, JSON.stringify(over));
  assert.equal(started(1, { jobs: 6 }).lease.jobs, 6);
  for (const over of [{ single: true }, { elastic: true }]) assert.equal(started(1, over).lease.learnt, undefined, JSON.stringify(over));
});

test("HEY-581: a parked lease asks again for what it booked and not for all that is free, by `suite` and by `resume`", () => {
  for (const wide of [false, true]) {
    for (const op of ["suite", "resume"] as const) assert.deepEqual(parkedAndBack({ wide, op }), [6, undefined], `${op}, wide ${wide}`);
  }
});

/** A `suite` or `resume` reply that nothing reads. */
const unread = (): void => {};

/** The cores and the parked mark of a lease of 6, `wide` or fixed, that was parked and asked for again by `op`. */
function parkedAndBack({ wide, op }: ParkedAsk): unknown[] {
  const { desk } = started(5, wide ? { wide: true } : {});
  desk.park(1, {});
  if (op === "suite") desk.suite({ pid: 1, by: {} }, unread);
  else desk.resume(1, unread);
  return [fullJobs(leaseOf(desk)), leaseOf(desk).parked];
}

test("HEY-581: a suite started inside a lease of 2 cores keeps 3 over the next looks", () => {
  for (const wide of [false, true]) assert.deepEqual(suiteInside({ wide }), [3, 3], `wide ${wide}`);
});

/** The cores and the most of a lease of 2, `wide` or fixed, three looks after a suite started inside it. */
function suiteInside({ wide }: Pick<ParkedAsk, "wide">): unknown[] {
  const made = started(1, wide ? { wide: true } : {});
  assert.equal(leaseOf(made.desk).jobs, 2);
  made.desk.suite({ pid: 1, by: {} }, unread);
  for (let look = 0; look < 3; look++) lookLater(made);
  return [leaseOf(made.desk).jobs, leaseOf(made.desk).elastic?.most];
}

/** One look of the `desk`, 5 s of its `world` after the last. */
function lookLater({ desk, world }: MadeDesk): void {
  Object.assign(world, { now: world.now + 5000 });
  desk.sweep();
}

test("HEY-581: a command that makes scopes of its own gets the cores it would have had, and none of them counts as lent", () => {
  for (const over of [{}, { wide: true }] as const) {
    const { lease: without } = started(null, over);
    assert.deepEqual(heldOnceItMakesScopes(over), [without.jobs, without.jobs], JSON.stringify(over));
  }
});

/** What a lease of the ask `over`, booked by use, holds and started on once its command made scopes of its own. */
function heldOnceItMakesScopes(over: Partial<Ask>): unknown[] {
  const { desk, world } = started(2.6, over);
  makesScopes(world);
  desk.sweep();
  return [leaseOf(desk).jobs, leaseOf(desk).elastic?.startedJobs];
}

/** The host of `world`, with a scope of the command beside its own. */
function makesScopes(world: MadeDesk["world"]): void {
  const scopes = [scopeSample({ unit: SCOPE, scope: SCOPE, bytes: GB }), scopeSample({ unit: SCOPE, scope: "agent-org-run-HEY_1-cmd-12-break-check.scope", bytes: GB })];
  Object.assign(world, { sample: hostSample({ scopes }) });
}

test("HEY-581: a restarted board that is told of a learnt lease knows what it would have had, and that a fixed one was fixed", () => {
  const { lease } = started(2.6);
  const { desk, world } = madeUpDesk();
  const answer = desk.hold({ pid: 1, name: NAME, scope: SCOPE, jobs: lease.jobs, memoryBytes: lease.memoryBytes, at: 0, elastic: lease.elastic, learnt: lease.learnt, wasFixed: true });
  assert.ok(answer.ok);
  assert.deepEqual([answer.lease.learnt, answer.lease.coresUsed, answer.lease.mostJobs], [lease.learnt, { jobs: 4, wasFixed: true }, lease.mostJobs]);
  makesScopes(world);
  desk.sweep();
  assert.equal(leaseOf(desk).jobs, lease.mostJobs);
});

test("HEY-581: an ask that waits is booked at the learnt cores once it starts", () => {
  const made = deskOf(2.6);
  const first = granted(asked(made.desk, { pid: 2, name: "other", jobs: 12 }));
  const waiting = asked(made.desk, ask({ suite: true, wide: true }));
  assert.match(JSON.stringify(waiting.answers), /waits for CPU/);
  made.desk.release(first.id);
  assert.equal(granted(waiting).jobs, 4);
});

test("HEY-581: a suite started inside a lease booked above 3 cores may still use all it booked", () => {
  const { desk } = started(5);
  desk.suite({ pid: 1, by: {} }, unread);
  assert.deepEqual([fullJobs(leaseOf(desk)), leaseOf(desk).elastic?.most], [6, 6]);
});

test("HEY-581: a waiting suite whose command was seen to use little is given back its 3 cores", () => {
  const made = deskOf(2.6);
  asked(made.desk, { pid: 2, name: "other", wide: true, jobs: 13, minJobs: 2 });
  asked(made.desk, ask({ suite: true, wide: true }));
  for (let look = 0; look < 30; look++) lookLater(made);
  assert.deepEqual(made.desk.leases().map((lease) => [lease.pid, lease.jobs]), [[2, 9], [1, 3]]);
});
