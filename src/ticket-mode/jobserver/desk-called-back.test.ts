/** HEY-526: an elastic lease that named a --min-jobs gives cores back to a round that waits for CPU and to an ask that has waited a minute */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { admit } from "../host-pressure/admission.ts";
import type { Admission } from "../host-pressure/admission.types.ts";
import { GB, hostSample } from "../host-pressure/samples.test.support.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { asked, madeUpDesk } from "./desk.test.support.ts";
import type { MadeCheck, World } from "./desk.test.support.types.ts";
import type { Desk } from "./desk.ts";
import type { Reasoned } from "./desk.types.ts";
import type { Lease, ShareAsk } from "./index.types.ts";
import { waitingStarts } from "./waiting/waiting-starts.ts";

const CANDIDATE = { role: "round", keys: ["run:round:atomaut"] };

const granted = ({ answers }: ReturnType<typeof asked>): Lease => {
  const last = answers.at(-1);
  assert.ok(last?.ok, JSON.stringify(answers));
  return last.lease;
};

/** What the holder of `lease` asks with `running` copies under way. */
const askOf = (lease: Lease, running: number): ShareAsk => {
  const { pid, name, at, elastic } = lease;
  return { pid, name, at, startedJobs: present(elastic, "the elastic part of the lease").startedJobs, perJobBytes: present(elastic, "the elastic part of the lease").perJobBytes, least: present(elastic, "the elastic part of the lease").least, running };
};

const share = (desk: Desk, ask: ShareAsk): number => {
  const answer = desk.share(ask);
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.jobs;
};

/** Put a fixed lease of `jobs` on `desk` for process 2, as one that already runs. */
const holdOther = (desk: Desk, jobs: number): void => void desk.hold({ pid: 2, name: "other", jobs, memoryBytes: GB, at: 0 });

/** A calm host of 16 cores and 2 runs, a break check of 8 that started with 8 and may go down to `least`, and a fixed lease of `other` jobs beside it; with 6 no core is free and the 2 kept for short work are used up. */
function withCheck(other: number, least = 1): MadeCheck {
  const made = madeUpDesk();
  const check = granted(asked(made.desk, { pid: 1, name: "break-check", jobs: 8, minJobs: least, elastic: true }));
  holdOther(made.desk, other);
  return { ...made, check };
}

/** What admission says of a round on the host of `world` with the leases of `desk`. */
const admitted = (desk: Desk, world: World): Admission =>
  admit(CANDIDATE, { sample: world.sample, state: world.state, ledger: desk.leases(), peaks: world.peaks, runs: world.runs }, { runs: world.runs, claims: [] });

/** Put the round of an open pull request, with the wait admission gives it beside the leases of `desk`, among what the desk of `world` is told waits. */
function roundWaits(desk: Desk, world: World): void {
  const admission = admitted(desk, world);
  assert.ok("wait" in admission, "the round waits");
  const entry = { phase: "queued", ticket: { key: "A11-1046", description: "", labels: [] }, review: [{ url: "https://github.com/me/atomaut/pull/1" }], fitWait: { wait: admission.wait, brief: admission.brief, on: admission.on } } as unknown as Entry;
  Object.assign(world, { starts: waitingStarts({ queue: { entries: [entry] } as unknown as Queue, clones: [], plans: false }, world.peaks, world.sample) });
}

test("HEY-526: a check with 8 cores and a waiting round goes down by what the round needs once running copies end, and the round starts", () => {
  const { desk, world, check } = withCheck(6);
  assert.equal(check.jobs, 8);
  roundWaits(desk, world);
  assert.equal(share(desk, askOf(check, 8)), 5);
  assert.equal(desk.leases()[0].jobs, 8);
  assert.ok("wait" in admitted(desk, world), "no core is given while the copies run");
  assert.deepEqual([share(desk, askOf(check, 6)), desk.leases()[0].jobs], [5, 6]);
  assert.ok("wait" in admitted(desk, world));
  assert.deepEqual([share(desk, askOf(check, 5)), desk.leases()[0].jobs], [5, 5]);
  assert.ok("start" in admitted(desk, world));
});

test("HEY-526: with nothing waiting a check keeps its cores, also beside a round that waits for memory", () => {
  const { desk, world, check } = withCheck(4);
  assert.deepEqual([share(desk, askOf(check, 8)), share(desk, askOf(check, 8))], [8, 8]);
  const entry = { phase: "queued", ticket: { key: "A11-1046", description: "", labels: [] }, review: [{ url: "https://github.com/me/atomaut/pull/1" }], fitWait: { wait: "waits for memory", brief: "memory", on: "memory" } } as unknown as Entry;
  world.starts = waitingStarts({ queue: { entries: [entry] } as unknown as Queue, clones: [], plans: false }, world.peaks, world.sample);
  assert.equal(share(desk, askOf(check, 8)), 8);
});

test("HEY-526: an ask calls cores back once it has waited 60 seconds, and not at 59", () => {
  const { desk, world, check } = withCheck(4);
  asked(desk, { pid: 2, name: "suite", jobs: 2, wait: true });
  world.now += 59_000;
  assert.equal(share(desk, askOf(check, 8)), 8);
  world.now += 1000;
  assert.equal(share(desk, askOf(check, 8)), 6);
});

test("HEY-526: the given-back cores serve the ask, and the check does not grow back while it waits", () => {
  const { desk, world, check } = withCheck(4);
  const waiting = asked(desk, { pid: 2, name: "suite", jobs: 2, wait: true });
  world.now += 60_000;
  assert.equal(share(desk, askOf(check, 6)), 6);
  assert.equal(granted(waiting).jobs, 2);
});

test("HEY-526: a lease that names no least gives no more to a round than before", () => {
  const made = madeUpDesk();
  const check = granted(asked(made.desk, { pid: 1, name: "replay", jobs: 8, elastic: true }));
  holdOther(made.desk, 6);
  roundWaits(made.desk, made.world);
  assert.equal(share(made.desk, askOf(check, 8)), 6);
});

test("HEY-526: nothing is called back under pressure", () => {
  const { desk, world, check } = withCheck(6);
  roundWaits(desk, world);
  world.state = { state: "pressure", why: "cpu", quiet: 0 };
  assert.equal(share(desk, askOf(check, 8)), 1);
  assert.deepEqual(desk.givingBack(), []);
});

test("HEY-526: the desk says which lease gives back, how many cores and who waits", () => {
  const { desk, world, check } = withCheck(6);
  assert.deepEqual(desk.givingBack(), []);
  roundWaits(desk, world);
  assert.deepEqual(desk.givingBack(), [{ name: "break-check", unit: check.unit, cores: 3, caller: "A11-1046", more: 0 }]);
});

test("HEY-526: a waiting ask is named by its command and holder", () => {
  const { desk, world, check } = withCheck(4);
  asked(desk, { pid: 2, name: "suite", jobs: 2, wait: true });
  world.now += 60_000;
  assert.deepEqual(desk.givingBack(), [{ name: "break-check", unit: check.unit, cores: 2, caller: "suite (HEY-2)", more: 0 }]);
});

/** The jobs on the ledger of `desk`, together. */
const leased = (desk: Desk): number => desk.leases().reduce((sum, lease) => sum + lease.jobs, 0);

test("HEY-526: no elastic lease is given or grows into the cores kept for short work, at the grant, after growth, after a round was served and taken back on", () => {
  const { desk, world } = madeUpDesk();
  const check = granted(asked(desk, { pid: 1, name: "break-check", jobs: 16, minJobs: 1, elastic: true }));
  assert.equal(check.jobs, 12);
  desk.sweep();
  world.now += 60_000;
  assert.equal(share(desk, askOf(check, 12)), 12);
  world.starts = [{ key: "A11-1046", jobs: 1 }];
  assert.deepEqual([share(desk, askOf(check, 11)), leased(desk)], [11, 11]);
  world.starts = [];
  assert.equal(share(desk, askOf(check, 11)), 12);
  desk.release(check.id);
  assert.equal(share(desk, { ...askOf(check, 16), startedJobs: 16 }), 12);
});

test("HEY-526: the reserve outranks the least: what runs take later shrinks a lease under its --min-jobs", () => {
  const { desk, check } = withCheck(10, 4);
  assert.equal(share(desk, askOf(check, 8)), 2);
});

test("HEY-526: an elastic ask with a --min-jobs waits until that many cores are free", () => {
  const made = madeUpDesk();
  holdOther(made.desk, 10);
  const waiting = asked(made.desk, { pid: 1, name: "break-check", jobs: 8, minJobs: 4, elastic: true, wait: true });
  assert.deepEqual(waiting.answers.map((answer) => answer.ok), [false]);
  made.desk.release(made.desk.leases()[0].id);
  assert.deepEqual([granted(waiting).jobs, present(granted(waiting).elastic, "the elastic part of the granted lease").least], [8, 4]);
});

test("HEY-526: an elastic ask with a --min-jobs waits until the memory of that many fits", () => {
  const made = madeUpDesk();
  made.world.sample = hostSample({ availableBytes: 6 * GB });
  const waiting = asked(made.desk, { pid: 1, name: "break-check", jobs: 8, minJobs: 4, memoryBytes: 16 * GB, elastic: true, wait: true });
  assert.match((waiting.answers[0] as Reasoned).reason, /^waits for memory: needs about 8\.0 GB/);
});

test("HEY-526: an elastic ask whose --min-jobs the host could never give is refused", () => {
  const made = madeUpDesk();
  const refused = asked(made.desk, { pid: 1, name: "break-check", jobs: 20, minJobs: 15, elastic: true, wait: true });
  assert.match((refused.answers[0] as Reasoned).reason, /asks for 15 jobs/);
});

test("HEY-526: an elastic ask with --min-jobs=1 is given a lone job on an empty ledger short of memory, as one with none is", () => {
  const made = madeUpDesk();
  made.world.sample = hostSample({ availableBytes: 6 * GB });
  assert.equal(granted(asked(made.desk, { pid: 1, name: "break-check", jobs: 8, minJobs: 1, memoryBytes: 80 * GB, elastic: true, wait: true })).jobs, 1);
});

test("HEY-526: an ask short of memory for its --min-jobs calls for that many, not for the fewer that fit now", () => {
  const { desk, world, check } = withCheck(0);
  world.sample = hostSample({ availableBytes: 18 * GB });
  const waiting = asked(desk, { pid: 2, name: "suite", jobs: 4, minJobs: 4, memoryBytes: 8 * GB, wait: true });
  world.now += 60_000;
  assert.equal(share(desk, askOf(check, 8)), 3);
  assert.equal(share(desk, askOf(check, 3)), 3);
  assert.equal(granted(waiting).jobs, 4);
});

test("HEY-526: a queued elastic ask is told it needs its --min-jobs", () => {
  const made = madeUpDesk();
  holdOther(made.desk, 14);
  const waiting = asked(made.desk, { pid: 1, name: "break-check", jobs: 8, minJobs: 4, elastic: true, wait: true });
  assert.match((waiting.answers[0] as Reasoned).reason, /^8 jobs \(4 at least\) need 4 of the /);
});

test("HEY-526: an ask from a shell is named as one", () => {
  const { desk, world } = withCheck(4);
  asked(desk, { pid: 3, name: "suite", jobs: 3, wait: true });
  world.now += 60_000;
  assert.equal(desk.givingBack()[0]?.caller, "suite (a person's shell)");
});

test("HEY-526: an ask from a service is named by its service", () => {
  const { desk, world } = withCheck(4);
  world.services[4] = "x.service";
  asked(desk, { pid: 4, name: "replay", jobs: 3, wait: true });
  world.now += 60_000;
  assert.equal(desk.givingBack()[0]?.caller, "replay (x.service)");
});

test("HEY-526: nothing is called back on a host that cannot be read, or one under its memory floor", () => {
  const { desk, world } = withCheck(6);
  world.starts = [{ key: "A11-1046", jobs: 1 }];
  assert.equal(desk.givingBack().length, 1);
  const read = world.sample;
  world.sample = { at: 0, unavailable: "no", cores: 16, freeBytes: GB };
  assert.deepEqual(desk.givingBack(), []);
  world.sample = hostSample({ availableBytes: 0 });
  assert.deepEqual(desk.givingBack(), []);
  world.sample = read;
});

test("HEY-526: the answer says who the cores are kept for only when that cuts it, and a lease can be called down to 1", () => {
  const { desk, world, check } = withCheck(4);
  const uncut = desk.share(askOf(check, 8));
  assert.ok(uncut.ok);
  assert.equal(uncut.reason, "calm: your part of what is free");
  world.starts = [{ key: "A11-1046", jobs: 1 }];
  const exact = desk.share(askOf(check, 8));
  assert.ok(exact.ok);
  assert.deepEqual([exact.jobs, exact.reason], [7, "cores are called back: A11-1046 waits"]);
  world.starts = [{ key: "A11-1046", jobs: 7 }];
  assert.equal(share(desk, askOf(check, 8)), 1);
});

test("HEY-526: a lease that would be said to hold too little is not, when the cores are called back", () => {
  const { desk, world } = madeUpDesk();
  const check = granted(asked(desk, { pid: 1, name: "break-check", jobs: 12, minJobs: 1, elastic: true }));
  share(desk, askOf(check, 2));
  world.starts = [{ key: "A11-1046", jobs: 10 }];
  share(desk, askOf(check, 2));
  desk.sweep();
  world.now += 600_000;
  assert.equal(desk.small().length, 0);
  world.starts = [];
  assert.equal(desk.small().length, 1);
});

test("HEY-526: cores are not kept for an elastic ask whose --min-jobs the host could not give while the runs hold what they do", () => {
  const made = madeUpDesk();
  made.world.runs = 8;
  asked(made.desk, { pid: 1, name: "break-check", jobs: 8, minJobs: 8, elastic: true, wait: true });
  made.world.now += 200_000;
  assert.equal(made.desk.waiting()[0]?.reserved, undefined);
});

test("HEY-526: a queued elastic ask is told it cannot start by its --min-jobs, without being told to use --elastic, and one with none needs 1", () => {
  const made = madeUpDesk();
  made.world.runs = 8;
  const stuck = asked(made.desk, { pid: 1, name: "break-check", jobs: 8, minJobs: 8, elastic: true, wait: true });
  assert.match((stuck.answers[0] as Reasoned).reason, /cannot start while the runs use what they use now: ask for 6 or fewer$/);
  const full = madeUpDesk();
  holdOther(full.desk, 16);
  const one = asked(full.desk, { pid: 1, name: "replay", jobs: 8, elastic: true, wait: true });
  assert.match((one.answers[0] as Reasoned).reason, /^8 jobs \(1 at least\) need 1 of the /);
});

test("HEY-526: an ask of a run that is no ticket's is named by its unit", () => {
  const { desk, world } = withCheck(4);
  world.units[3] = "a-board-run";
  asked(desk, { pid: 3, name: "suite", jobs: 3, wait: true });
  world.now += 60_000;
  assert.equal(desk.givingBack()[0]?.caller, "suite (a-board-run)");
});

test("HEY-526: a lease already down to what is called for is told the reason it had", () => {
  const { desk, world, check } = withCheck(6);
  world.starts = [{ key: "A11-1046", jobs: 1 }];
  share(desk, askOf(check, 5));
  const settled = desk.share(askOf(check, 5));
  assert.ok(settled.ok);
  assert.deepEqual([settled.jobs, settled.reason], [5, "calm for under 60 s: no growth yet"]);
});
