/** HEY-306: a wide ask is served though small ones keep coming: it may start on fewer jobs, and the cores that come free are kept for it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { connectJobserver } from "./client.ts";
import { asked, closedAfter, madeUpDesk, socketPath, UNIT_A, until } from "./desk.test.support.ts";
import type { World } from "./desk.test.support.types.ts";
import type { Desk } from "./desk.ts";
import type { Lease, ShareAsk } from "./index.types.ts";
import { capacityOf, leastOf, MEMORY_KEPT_MS, PASSED_OVER_MS } from "./reservation.ts";
import type { Asked, LeastOption, Small, WaitedAndJobs } from "./reservation.types.ts";
import { serveJobserver } from "./socket.ts";


const STEP_MS = 30_000;
const SMALL_PIDS = [11, 12, 13, 14];
const CALM = { state: "calm", why: "nothing is stalling", quiet: 0 } as const;

const leaseIn = ({ answers }: Asked): Lease | undefined => {
  const last = answers.at(-1);
  return last?.ok ? last.lease : undefined;
};

const granted = (ask: Asked): Lease => {
  const lease = leaseIn(ask);
  assert.ok(lease, JSON.stringify(ask.answers));
  return lease;
};

const reasonIn = ({ answers }: Asked): string => {
  const last = present(answers.at(-1), "the last answer of the reservation");
  assert.ok(!last.ok, JSON.stringify(answers));
  return last.reason;
};


/** Four small leases of 3 jobs, one released and asked for again every 30 s, while process 1 asks for 8, with the `least` it names: the ms the wide one waited, and its jobs. */
function smallAsksKeepComing(least: LeastOption = {}): WaitedAndJobs {
  const { desk, world } = madeUpDesk();
  const small = SMALL_PIDS.map((pid) => asked(desk, { pid, jobs: 3, wait: true }));
  const wide = asked(desk, { pid: 1, name: "replay", jobs: 8, ...least, wait: true });
  for (let step = 0; step < 40 && leaseIn(wide) === undefined; step++) turnOver({ desk, world, small }, step % small.length);
  return { waitedMs: world.now - 1000, jobs: granted(wide).jobs };
}

/** 30 s on in `world`, release from `desk` the lease of the ask of `small` at `turn`, if it has one yet, and ask for it again. */
function turnOver({ desk, world, small }: Small, turn: number): void {
  const lease = leaseIn(small[turn]);
  after(desk, world, STEP_MS);
  if (lease === undefined) return;
  desk.release(lease.id);
  small.fill(asked(desk, { pid: SMALL_PIDS[turn], jobs: 3, wait: true }), turn, turn + 1);
}

/** Move the clock of `world` on by `ms`, and let `desk` look. */
function after(desk: Desk, world: World, ms: number): void {
  Object.assign(world, { now: world.now + ms });
  desk.sweep();
}

test("HEY-306: small asks keep coming, and a wide one that needs all 8 jobs holds them by 3 minutes and one small lease's life", () => {
  const { waitedMs, jobs } = smallAsksKeepComing({ minJobs: 8 });
  assert.equal(jobs, 8);
  assert.ok(waitedMs <= PASSED_OVER_MS + SMALL_PIDS.length * STEP_MS, `${waitedMs}`);
});

test("HEY-306: small asks keep coming, and a plain wide one is served half its jobs or more within the same limit", () => {
  const { waitedMs, jobs } = smallAsksKeepComing();
  assert.ok(jobs >= 4, `${jobs}`);
  assert.ok(waitedMs <= PASSED_OVER_MS + SMALL_PIDS.length * STEP_MS, `${waitedMs}`);
});

test("HEY-306: the fewest jobs an ask may start with are its --min-jobs, else all of them for 3 minutes and then half, rounded up", () => {
  assert.equal(leastOf({ jobs: 7, minJobs: 6 }, 0), 6);
  assert.deepEqual([leastOf({ jobs: 7 }, PASSED_OVER_MS - 1), leastOf({ jobs: 7 }, PASSED_OVER_MS)], [7, 4]);
  assert.deepEqual([{}, { jobs: 3, single: true }, { jobs: 3, elastic: true }].map((ask) => leastOf(ask, PASSED_OVER_MS)), [null, null, null]);
});

/** A desk with 4 cores free, on which a `--min-jobs` ask of process 1 has been passed over for 3 minutes, needing all its `minJobs`. */
function kept(minJobs: number) {
  const made = fourFree();
  const wide = asked(made.desk, { pid: 1, name: "replay", jobs: minJobs, minJobs, wait: true });
  after(made.desk, made.world, 5 * 60_000);
  return { ...made, wide };
}

/** A desk where process 2 holds 8 of the 12 cores a lease can take, so 4 are free. */
function fourFree() {
  const made = madeUpDesk();
  const fixed = granted(asked(made.desk, { pid: 2, jobs: 8 }));
  return { ...made, fixed };
}

test("HEY-306: 6 jobs asked with 4 free wait 3 minutes and then start on 4, with memory for 4", () => {
  const { desk, world } = fourFree();
  const waiting = asked(desk, { pid: 1, jobs: 6, wait: true });
  after(desk, world, PASSED_OVER_MS - 1);
  assert.equal(leaseIn(waiting), undefined);
  after(desk, world, 1);
  const lease = granted(waiting);
  assert.deepEqual([lease.jobs, lease.memoryBytes, lease.coreCut, lease.asked], [4, 4 * GB, true, 6]);
});

test("HEY-306: --min-jobs=4 starts on 4 at once, and --min-jobs=6 goes on waiting", () => {
  const freeDesk = fourFree().desk;
  assert.equal(granted(asked(freeDesk, { pid: 1, jobs: 6, minJobs: 4 })).jobs, 4);
  const { desk, world } = fourFree();
  const all = asked(desk, { pid: 1, jobs: 6, minJobs: 6, wait: true });
  after(desk, world, PASSED_OVER_MS);
  assert.equal(leaseIn(all), undefined);
});

test("HEY-306: a --min-jobs also bounds the cut made by memory, and an ask without one is still cut to what memory holds", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 6 * GB + FLOOR });
  const bounded = asked(desk, { pid: 1, jobs: 8, minJobs: 6, wait: true });
  assert.equal(reasonIn(bounded), "waits for memory: needs about 6.0 GB, 4.0 GB free");
  assert.equal(granted(asked(desk, { pid: 2, jobs: 8 })).jobs, 4);
});

test("HEY-306: an ask with a --min-jobs is judged by it, so 20 jobs that 4 would do are not refused on 16 cores", () => {
  const roomy = madeUpDesk().desk;
  assert.equal(granted(asked(roomy, { pid: 1, jobs: 20, minJobs: 4 })).jobs, 12);
  const crowded = madeUpDesk().desk;
  assert.match(reasonIn(asked(crowded, { pid: 1, jobs: 20, wait: true })), /a run can be given at most 13/);
});

test("HEY-306: an ask held back by the reservation says for whom, and is refused with those words when it does not wait", () => {
  const { desk } = kept(8);
  assert.deepEqual(asked(desk, { pid: 3, jobs: 2 }).answers, [{ ok: false, reason: `waits: cores are kept for replay (${UNIT_A}), which asked for 8 jobs 5 min ago` }]);
});

test("HEY-306: one-job asks pass the reservation, two at a time and no more", () => {
  const { desk } = kept(8);
  const first = granted(asked(desk, { pid: 11, jobs: 1 }));
  const second = granted(asked(desk, { pid: 12, single: true, memoryBytes: GB }));
  assert.deepEqual([first.passed, second.passed], [true, true]);
  assert.match(reasonIn(asked(desk, { pid: 13, jobs: 1 })), /cores are kept for replay/);
  desk.release(first.id);
  granted(asked(desk, { pid: 13, jobs: 1 }));
});

test("HEY-306: no one-job ask passes when the ask cores are kept for needs every one it could have", () => {
  const { desk } = kept(12);
  assert.equal(capacityOf({ unit: UNIT_A, pid: 1 }, { sample: hostSample(), state: CALM, ledger: desk.leases(), runCores: 2 }, []), 12);
  assert.match(reasonIn(asked(desk, { pid: 11, jobs: 1 })), /cores are kept for replay/);
});

test("HEY-306: an ask its own run's lease blocks gets no reservation, and others are served", () => {
  const { desk, world } = madeUpDesk();
  granted(asked(desk, { pid: 1, jobs: 8 }));
  const blocked = asked(desk, { pid: 1, jobs: 8, minJobs: 8, wait: true });
  after(desk, world, PASSED_OVER_MS);
  assert.equal(granted(asked(desk, { pid: 3, jobs: 3 })).passed, undefined);
  assert.equal(leaseIn(blocked), undefined);
});

test("HEY-306: an ask short of memory gives the cores up after 10 minutes, and has them again 3 minutes later", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ availableBytes: 14 * GB + FLOOR });
  granted(asked(desk, { pid: 2, jobs: 1, memoryBytes: 8 * GB }));
  asked(desk, { pid: 1, name: "replay", jobs: 8, minJobs: 8, wait: true });
  after(desk, world, PASSED_OVER_MS);
  assert.match(reasonIn(asked(desk, { pid: 3, jobs: 2 })), /cores are kept for replay/);
  after(desk, world, MEMORY_KEPT_MS - 1);
  assert.match(reasonIn(asked(desk, { pid: 3, jobs: 2 })), /cores are kept for replay/);
  after(desk, world, 1);
  const freed = granted(asked(desk, { pid: 3, jobs: 2 }));
  desk.release(freed.id);
  after(desk, world, PASSED_OVER_MS);
  assert.match(reasonIn(asked(desk, { pid: 3, jobs: 2 })), /cores are kept for replay/);
});

test("HEY-306: an ask short of cores keeps them for longer than 10 minutes", () => {
  const { desk, world } = kept(8);
  after(desk, world, MEMORY_KEPT_MS);
  after(desk, world, MEMORY_KEPT_MS);
  assert.match(reasonIn(asked(desk, { pid: 3, jobs: 2 })), /cores are kept for replay/);
});

test("HEY-306: a withdrawn ask frees the cores kept for it at once", () => {
  const { desk, wide } = kept(8);
  const small = asked(desk, { pid: 3, jobs: 2, wait: true });
  assert.equal(leaseIn(small), undefined);
  wide.withdraw();
  desk.serve();
  assert.equal(granted(small).jobs, 2);
});

test("HEY-306: the oldest ask takes the cores it now fits, though a younger one that does not fit has waited long too", () => {
  const { desk, world } = madeUpDesk();
  const leases = [11, 12, 13].map((pid) => granted(asked(desk, { pid, jobs: 4 })));
  const older = asked(desk, { pid: 1, jobs: 4, minJobs: 4, wait: true });
  const younger = asked(desk, { pid: 2, jobs: 8, minJobs: 8, wait: true });
  after(desk, world, PASSED_OVER_MS);
  desk.release(leases[0].id);
  assert.equal(granted(older).jobs, 4);
  assert.equal(leaseIn(younger), undefined);
});

test("HEY-306: a run that holds a lease and asks again is not held behind an ask that needs that lease to end", () => {
  const { desk, world } = madeUpDesk();
  granted(asked(desk, { pid: 1, jobs: 4 }));
  const wide = asked(desk, { pid: 2, jobs: 12, minJobs: 12, wait: true });
  after(desk, world, PASSED_OVER_MS);
  const nested = asked(desk, { pid: 1, jobs: 2, wait: true });
  after(desk, world, 5000);
  assert.equal(granted(nested).jobs, 2);
  assert.equal(leaseIn(wide), undefined);
});

test("HEY-306: brief shortages of memory far apart do not add up to the 10 minutes that lose the cores", () => {
  const { desk, world } = kept(8);
  const short = hostSample({ availableBytes: 2 * GB + FLOOR });
  const enough = world.sample;
  for (const sample of [short, enough, short]) {
    Object.assign(world, { sample });
    after(desk, world, sample === enough ? MEMORY_KEPT_MS : 5000);
  }
  Object.assign(world, { sample: enough });
  assert.match(reasonIn(asked(desk, { pid: 3, jobs: 2 })), /cores are kept for replay/);
});

test("HEY-306: a new ask has no turn before one that waits and now fits", () => {
  const { desk, world } = fourFree();
  const older = asked(desk, { pid: 1, jobs: 6, wait: true });
  world.now += PASSED_OVER_MS;
  assert.match(reasonIn(asked(desk, { pid: 3, jobs: 4 })), /^waits for CPU/);
  assert.equal(granted(older).jobs, 4);
});

/** A busy host with a fixed lease of 6 and an elastic one of 3, then settled calm. */
function elasticBeside() {
  const made = madeUpDesk();
  made.world.state = { state: "busy", why: "load", quiet: 0 };
  const fixed = granted(asked(made.desk, { pid: 2, jobs: 6 }));
  const elastic = granted(asked(made.desk, { pid: 3, name: "grid", jobs: 12, memoryBytes: 12 * GB, elastic: true }));
  made.world.state = CALM;
  made.desk.sweep();
  made.world.now += 60_000;
  return { ...made, fixed, elastic };
}

const shareAsk = ({ pid, name, at, elastic }: Lease): ShareAsk => ({ pid, name, at, startedJobs: present(elastic, "the elastic settings of the lease").startedJobs, perJobBytes: present(elastic, "the elastic settings of the lease").perJobBytes, running: 1 });

test("HEY-306: an elastic lease does not grow while cores are kept, and gives back what was lent", () => {
  const { desk, world, elastic } = elasticBeside();
  const grown = desk.share(shareAsk(elastic));
  assert.ok(grown.ok && grown.jobs > elastic.jobs, JSON.stringify(grown));
  const wide = asked(desk, { pid: 1, jobs: 6, wait: true });
  after(desk, world, PASSED_OVER_MS);
  const back = desk.share(shareAsk(elastic));
  assert.ok(back.ok && back.jobs === elastic.jobs, JSON.stringify(back));
  assert.equal(granted(wide).jobs, 3);
});

test("HEY-306: while cores are kept, an elastic lease says why it does not grow", () => {
  const { desk, world, elastic } = elasticBeside();
  asked(desk, { pid: 1, jobs: 12, minJobs: 12, wait: true });
  after(desk, world, PASSED_OVER_MS);
  const answer = desk.share(shareAsk(elastic));
  assert.deepEqual([answer.ok && answer.jobs, answer.reason], [elastic.jobs, "cores are kept for an ask that waits: no growth"]);
});

test("HEY-306: the list names each ask that waits: its run, what it asked, how long, and what it waits for", () => {
  const { desk, world } = fourFree();
  assert.deepEqual(madeUpDesk().desk.waiting(), []);
  asked(desk, { pid: 1, name: "replay", jobs: 6, wait: true });
  world.now += 60_000;
  assert.deepEqual(desk.waiting(), [{ name: "replay", pid: 1, unit: UNIT_A, jobs: 6, since: 1000, waitedMs: 60_000, reason: "waits for CPU: asks for 6 jobs, 4 free", freeJobs: 4 }]);
});

test("HEY-306: the list marks the ask cores are kept for, with the fewer jobs that would do", () => {
  const { desk } = kept(8);
  asked(desk, { pid: 3, name: "lint", jobs: 2, wait: true });
  assert.deepEqual(desk.waiting().map(({ name, reserved, reason, freeJobs }) => [name, reserved, reason, freeJobs]), [
    ["replay", true, "waits for CPU: asks for 8 jobs, 4 free", 4],
    ["lint", undefined, `waits: cores are kept for replay (${UNIT_A}), which asked for 8 jobs 5 min ago`, undefined],
  ]);
});

test("HEY-306: when the connection that waits for the kept cores closes, those who wait are served at once", async () => {
  const { desk, world } = fourFree();
  const path = socketPath();
  const server = await serveJobserver(path, desk);
  closedAfter(() => server.close());
  const client = await connectJobserver(path);
  void client.acquire({ pid: 1, name: "replay", jobs: 8, minJobs: 8, wait: true }, () => {}).catch(() => {});
  await until(() => desk.waiting().length === 1);
  world.now += PASSED_OVER_MS;
  const small = asked(desk, { pid: 3, jobs: 2, wait: true });
  assert.equal(leaseIn(small), undefined);
  client.close();
  await until(() => leaseIn(small) !== undefined);
});
