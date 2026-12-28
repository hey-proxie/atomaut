/** HEY-143: a start is admitted when its kind's expected peak fits the live free memory and CPU tokens, and else waits with why */
import assert from "node:assert/strict";
import { test } from "node:test";

import { asked, madeUpDesk } from "../jobserver/desk.test.support.ts";
import type { Lease } from "../jobserver/index.types.ts";
import { admit } from "./admission.ts";
import type { Candidate, HostView, UnderWay } from "./admission.types.ts";
import type { ViewOverrides } from "./admission.types.ts";
import type { Peaks } from "./peaks.types.ts";
import { FLOOR, GB, hostSample, scopeSample } from "./samples.test.support.ts";

const WORKER: Candidate = { role: "worker", keys: ["run:worker:a/"] };
const BUSY: UnderWay = { runs: 1, claims: [] };

/** Five worker runs that each took 5 GB and half a core. */
const HEAVY: Peaks = { "run:worker:a/": Array.from({ length: 5 }, (_, at) => ({ memoryBytes: 5 * GB, cores: 0.5, at })) };

const view = (over: Readonly<ViewOverrides> = {}): HostView =>
  ({ sample: hostSample(), state: { state: "calm", why: "nothing stalls", quiet: 0 }, ledger: [], peaks: {}, ...over });

const waitOf = (answer: ReturnType<typeof admit>): string => ("wait" in answer ? answer.wait : "");

const hostWithAvailable = (availableBytes: number): HostView => view({ sample: hostSample({ availableBytes }) });

const hostOfTotal = (totalBytes: number): HostView => view({ sample: hostSample({ totalBytes, availableBytes: totalBytes }) });

test("HEY-143: a start that fits claims its kind's expected peak, or its role's default when none was measured", () => {
  assert.deepEqual(admit(WORKER, view({ peaks: HEAVY }), BUSY), { start: true, claim: { memoryBytes: 6 * GB, tokens: 1 } });
  for (const role of ["worker", "round", "talk", "reviewer"]) assert.deepEqual(admit({ role, keys: [] }, view(), BUSY), { start: true, claim: { memoryBytes: 4 * GB, tokens: 1 } }, role);
  for (const role of ["plan", "writer"]) assert.deepEqual(admit({ role, keys: [] }, view(), BUSY), { start: true, claim: { memoryBytes: 1.5 * GB, tokens: 1 } }, role);
});

test("HEY-143: a start past the free memory waits, saying what it needs, where the figure is from and what is free", () => {
  const short = view({ peaks: HEAVY, sample: hostSample({ availableBytes: 4.1 * GB + FLOOR }) });
  assert.deepEqual(admit(WORKER, short, BUSY), { wait: "waits for memory: needs about 6.0 GB (learnt from the last 5 worker runs), 2.1 GB free; 2 cores and 2.0 GB kept for short work", brief: "needs 6.0 GB", on: "memory" });
  const bare = admit(WORKER, hostWithAvailable(GB + FLOOR), BUSY);
  assert.equal(waitOf(bare), "waits for memory: needs about 4.0 GB (assumed: no worker run of its kind has been measured), 0.0 GB free; 2 cores and 2.0 GB kept for short work");
});

test("HEY-143: what the leases reserve and what earlier starts claim is not free", () => {
  const host = view({ peaks: HEAVY, sample: hostSample({ availableBytes: 10 * GB + FLOOR }) });
  assert.ok("start" in admit(WORKER, host, BUSY));
  assert.match(waitOf(admit(WORKER, host, { runs: 1, claims: [{ memoryBytes: 6 * GB, tokens: 1, at: 0 }] })), /^waits for memory: .*, 2\.0 GB free; 2 cores and 2\.0 GB kept for short work$/);
  const lease = { id: "l", unit: null, name: "test", jobs: 1, memoryBytes: 6 * GB, pid: 1, at: 0, baselineBytes: 0 };
  assert.match(waitOf(admit(WORKER, { ...host, ledger: [lease] }, BUSY)), /^waits for memory: .*, 2\.0 GB free; 2 cores and 2\.0 GB kept for short work$/);
});

test("HEY-143: a start waits for a CPU token when every core is held", () => {
  const host = view({ sample: hostSample({ cores: 2 }) });
  assert.ok("start" in admit(WORKER, host, { runs: 1, claims: [] }));
  assert.deepEqual(admit(WORKER, host, { runs: 2, claims: [] }), { wait: "waits for CPU: needs 1 core (assumed: no worker run of its kind has been measured), 0 free; 0 cores and 2.0 GB kept for short work", brief: "needs 1 core", on: "load" });
});

test("HEY-143: nothing starts on a host under pressure, and a host that cannot be read holds nothing back", () => {
  const pressed = view({ state: { state: "pressure", why: "memory some 12.0%", quiet: 0 } });
  assert.deepEqual(admit(WORKER, pressed, { runs: 0, claims: [] }), { wait: "waits while the host is under pressure (memory some 12.0%)", brief: "host under pressure" });
  assert.ok("start" in admit(WORKER, view({ sample: { at: 0, unavailable: "no PSI", cores: 1, freeBytes: 0 }, state: null }), BUSY));
});

test("HEY-143: a board with nothing under way starts one, whatever its kind has taken: waiting could then never end", () => {
  const small = view({ peaks: HEAVY, sample: hostSample({ availableBytes: 2 * GB + FLOOR, cores: 1 }) });
  assert.deepEqual(admit(WORKER, small, { runs: 0, claims: [] }), { start: true, claim: { memoryBytes: 2 * GB, tokens: 1 } });
  assert.match(waitOf(admit(WORKER, small, { runs: 0, claims: [{ memoryBytes: GB, tokens: 0, at: 0 }] })), /^waits for memory/);
});

test("HEY-143: a reviewer is never started past what is free", () => {
  const small = view({ peaks: HEAVY, sample: hostSample({ availableBytes: 0.5 * GB + FLOOR }) });
  assert.match(waitOf(admit({ role: "reviewer", keys: ["run:reviewer:a/"] }, small, { runs: 0, claims: [] })), /^waits for memory/);
});

const claimed = (role: string, totalBytes: number) => admit({ role, keys: [] }, hostOfTotal(totalBytes), BUSY);

test("HEY-290: a kind with no history is taken to need an eighth of the host, at most 9 GB and never less than before", () => {
  assert.deepEqual(claimed("worker", 96 * GB), { start: true, claim: { memoryBytes: 9 * GB, tokens: 1 } });
  assert.deepEqual(claimed("worker", 24 * GB), { start: true, claim: { memoryBytes: 3 * GB, tokens: 1 } });
  assert.deepEqual(claimed("worker", 8 * GB), { start: true, claim: { memoryBytes: 1.5 * GB, tokens: 1 } });
  assert.deepEqual(claimed("reviewer", 8 * GB), { start: true, claim: { memoryBytes: GB, tokens: 1 } });
});

/** A host with less free than a worker of {@link HEAVY} takes, whose finished or unfinished reviewer still has its scope, with `over` in place of what it names. */
const withReviewerScope = (over: Parameters<typeof view>[0] = {}): HostView =>
  view({ peaks: HEAVY, sample: hostSample({ availableBytes: 3 * GB + FLOOR, scopes: [scopeSample({ unit: "agent-org-run-reviewer_a_1", scope: "r.scope", bytes: GB })] }), ...over });

const IDLE: UnderWay = { runs: 0, claims: [] };

test("HEY-290: an idle host starts a worker past its figure beside a finished reviewer's scope, and waits while one is reviewing", () => {
  assert.deepEqual(admit(WORKER, withReviewerScope(), { ...IDLE, reviewing: false }), { start: true, claim: { memoryBytes: 3 * GB, tokens: 1 } });
  const reviewingHost = withReviewerScope();
  assert.match(waitOf(admit(WORKER, reviewingHost, { ...IDLE, reviewing: true })), /^waits for memory/);
});

test("HEY-290: with a lease held an idle host that is calm starts one past its figure, claiming what is free beside the lease and the reserve", () => {
  const host = withReviewerScope({ ledger: [reading(1, 0.5 * GB)] });
  assert.deepEqual(admit(WORKER, host, IDLE), { start: true, claim: { memoryBytes: 0.5 * GB, tokens: 1 } });
  const greedyHost = withReviewerScope({ ledger: [reading(16, 0.5 * GB)] });
  assert.deepEqual(admit(WORKER, greedyHost, IDLE), { start: true, claim: { memoryBytes: 0.5 * GB, tokens: 1 } }, "nor do the cores a lease holds stop it");
});

test("HEY-290: with a lease held an idle host waits when it is busy, not judged, or has nothing free above the reserve", () => {
  const ledger = [reading(1, 0.5 * GB)];
  const busyHost = withReviewerScope({ ledger, state: BUSY_STATE });
  const unjudgedHost = withReviewerScope({ ledger, state: null });
  const fullHost = withReviewerScope({ ledger: [reading(1, GB)] });
  assert.match(waitOf(admit(WORKER, busyHost, IDLE)), /^waits for memory/);
  assert.match(waitOf(admit(WORKER, unjudgedHost, IDLE)), /^waits for memory/);
  assert.match(waitOf(admit(WORKER, fullHost, IDLE)), /^waits for memory/);
});

/** Runs that each took 1 GB, as a worker that writes a design does. */
const LIGHT: Peaks = { "run:worker:a/": Array.from({ length: 5 }, (_, at) => ({ memoryBytes: GB, cores: 0.5, at })) };

test("one lease that holds all the memory does not stop the line: with nothing under way, one worker starts in what the lease leaves unused", () => {
  const host = view({ peaks: LIGHT, sample: hostSample({ load: 3 }), ledger: [reading(7, 40 * GB)] });
  const answer = admit(WORKER, host, IDLE);
  assert.ok("start" in answer && answer.claim.memoryBytes >= GB, waitOf(answer));
  assert.match(waitOf(admit(WORKER, host, BUSY)), /^waits for memory/, "a second worker waits for the lease");
  assert.match(waitOf(admit(WORKER, host, { ...IDLE, reviewing: true })), /^waits for memory/, "nor is it the one while a reviewer is reviewing");
  assert.match(waitOf(admit(WORKER, { ...host, state: BUSY_STATE }, IDLE)), /^waits for memory/, "a busy host lends nothing");
});

test("a round and a talk are the one start beside a full lease as a worker is, and wait like it beside a live run", () => {
  const host = view({ peaks: LIGHT, sample: hostSample({ load: 3 }), ledger: [reading(7, 40 * GB)] });
  const startsOf = (role: string): boolean[] => [IDLE, BUSY].map((underWay) => "start" in admit({ ...WORKER, role }, host, underWay));
  assert.deepEqual({ round: startsOf("round"), talk: startsOf("talk") }, { round: [true, false], talk: [true, false] });
});

test("the one worker beside a full lease leaves the floor and the reserve alone", () => {
  const host = (over: number) => view({ peaks: LIGHT, sample: hostSample({ load: 3, availableBytes: FLOOR + over }), ledger: [reading(7, 40 * GB)] });
  const waited = waitOf(admit(WORKER, host(3 * GB), IDLE));
  assert.match(waited, /^waits for memory/, "1 GB is unused beyond the 2 GB kept for short work, and the worker's 1 GB comes with a margin");
  assert.ok("start" in admit(WORKER, host(3.5 * GB), IDLE));
});

test("HEY-290: with or without a lease, pressure, the floor and another start's claim hold the idle host", () => {
  const claimed: UnderWay = { runs: 0, claims: [{ memoryBytes: 0, tokens: 0, at: 0 }] };
  const pressed: HostView["state"] = { state: "pressure", why: "memory some 12.0%", quiet: 0 };
  const assertHeld = (ledger: HostView["ledger"]): void => {
    const pressedHost = withReviewerScope({ ledger, state: pressed });
    const shortHost = view({ ledger, sample: hostSample({ availableBytes: 3 * GB }) });
    const ledgerHost = withReviewerScope({ ledger });
    assert.match(waitOf(admit(WORKER, pressedHost, IDLE)), /^waits while the host is under pressure/);
    assert.match(waitOf(admit(WORKER, shortHost, IDLE)), /keeps 4\.0 GB free$/);
    assert.match(waitOf(admit(WORKER, ledgerHost, claimed)), /^waits for memory/);
  };
  assertHeld([]);
  assertHeld([reading(1, 0.5 * GB)]);
});

const REVIEWER: Candidate = { role: "reviewer", keys: ["run:reviewer:a/"] };
const BUSY_STATE: HostView["state"] = { state: "busy", why: "load 20.0 past 16 cores", quiet: 0 };

/** A reading that holds `jobs` of the host's tokens and `memoryBytes` of its memory, and has used none of it. */
const reading = (jobs: number, memoryBytes: number = 0): Lease => ({ id: "l", unit: "agent-org-run-HEY_140", name: "dev-loop", jobs, memoryBytes, pid: 2, at: 0, baselineBytes: 0 });

test("HEY-156: a calm host with one greedy lease still admits a 1-core review", () => {
  const { desk, world } = madeUpDesk();
  world.sample = hostSample({ load: 3 });
  const greedy = asked(desk, { pid: 1 }).answers.at(-1);
  assert.ok(greedy?.ok && greedy.lease.jobs >= 12, JSON.stringify(greedy));
  const host = view({ sample: world.sample, ledger: desk.leases() });
  assert.deepEqual(admit(REVIEWER, host, { runs: world.runs, claims: [] }), { start: true, claim: { memoryBytes: 4 * GB, tokens: 1 } });
});

test("HEY-156: a review borrows the idle tokens and memory a lease holds, and the next start in the pass sees less", () => {
  const host = view({ sample: hostSample({ load: 3 }), ledger: [reading(15, 24 * GB)] });
  assert.deepEqual(admit(REVIEWER, host, BUSY), { start: true, claim: { memoryBytes: 4 * GB, tokens: 1 } });
  const taken = { runs: 1, claims: [{ memoryBytes: 4 * GB, tokens: 13, at: 0 }] };
  assert.match(waitOf(admit(REVIEWER, host, taken)), /^waits for CPU: needs 1 core .*, 0 free; none idle to borrow \(load 3\.0 of 16 cores\)$/);
});

test("HEY-156: nothing is borrowed beyond what measured use leaves idle, and the wait says why", () => {
  const busyLoad = view({ sample: hostSample({ load: 15.5 }), ledger: [reading(15)] });
  assert.equal(waitOf(admit(REVIEWER, busyLoad, BUSY)), "waits for CPU: needs 1 core (assumed: no reviewer run of its kind has been measured), 0 free; none idle to borrow (load 15.5 of 16 cores)");
  const crowded = view({ sample: hostSample({ load: 3, availableBytes: FLOOR }), ledger: [reading(1, 24 * GB)] });
  assert.match(waitOf(admit({ ...REVIEWER, keys: ["run:reviewer:b/"] }, { ...crowded, peaks: { "run:reviewer:b/": [{ memoryBytes: GB, cores: 1, at: 0 }] } }, BUSY)), /^waits for memory: needs about 1\.2 GB .*; none idle to borrow \(0\.0 GB unused\)$/);
});

test("HEY-249: a borrow leaves the host its floor, which is more than the 5% it left before", () => {
  const host = (over: number) => view({ sample: hostSample({ load: 3, availableBytes: FLOOR + over }), ledger: [reading(1, 24 * GB)] });
  assert.ok("start" in admit(REVIEWER, host(4.5 * GB), BUSY));
  const tight = host(3.5 * GB);
  assert.match(waitOf(admit(REVIEWER, tight, BUSY)), /none idle to borrow \(3\.5 GB unused\)$/);
});

test("HEY-156: a busy host lends nothing, so a reading that uses its cores is not crowded past its share", () => {
  const host = view({ sample: hostSample({ load: 3 }), state: BUSY_STATE, ledger: [reading(15)] });
  assert.equal(waitOf(admit(REVIEWER, host, BUSY)), "waits for CPU: needs 1 core (assumed: no reviewer run of its kind has been measured), 0 free; none idle to borrow (the host is busy)");
  assert.ok("start" in admit(REVIEWER, { ...host, ledger: [reading(12)] }, BUSY), "what is free, the reserve included, is still its own");
});

test("HEY-156: a worker does not take the reserve, but a planning run may", () => {
  const host = view({ sample: hostSample({ load: 3 }), ledger: [reading(13)] });
  assert.equal(waitOf(admit(WORKER, host, BUSY)), "waits for CPU: needs 1 core (assumed: no worker run of its kind has been measured), 0 free; 2 cores and 2.0 GB kept for short work");
  assert.ok("start" in admit({ role: "plan", keys: ["run:plan:a/"] }, host, BUSY));
  assert.ok("start" in admit(REVIEWER, host, BUSY));
  const lightLoad = view({ sample: hostSample({ load: 3 }), ledger: [reading(12)] });
  assert.ok("start" in admit(WORKER, lightLoad, BUSY));
});

test("HEY-249: under the floor a worker, a reviewer and the idle board's one start all wait, with the figures", () => {
  const short = view({ sample: hostSample({ availableBytes: 3 * GB }) });
  const wait = { wait: "waits for memory: the host has 3.0 GB available and keeps 4.0 GB free", brief: "host short of memory", on: "memory" };
  assert.deepEqual(admit(WORKER, short, BUSY), wait);
  assert.deepEqual(admit({ role: "reviewer", keys: ["run:reviewer:a/"] }, short, BUSY), wait);
  assert.deepEqual(admit(WORKER, short, { runs: 0, claims: [] }), wait);
});

test("HEY-291: a worker starts on the cores an elastic lease has on loan, and still waits on those a fixed one holds", () => {
  const sample = hostSample({ cores: 8 });
  const fixed = { id: "l", unit: null, name: "replay", jobs: 8, memoryBytes: GB, pid: 1, at: 0, baselineBytes: 0 };
  const fixedHost = view({ sample, ledger: [fixed] });
  assert.match(waitOf(admit(WORKER, fixedHost, BUSY)), /^waits for CPU/);
  const lent = { ...fixed, elastic: { startedJobs: 2, perJobBytes: GB } };
  assert.ok("start" in admit(WORKER, view({ sample, ledger: [lent] }), BUSY));
});

test("HEY-284: a writer, check, publish or deciding run may use the reserve, and a worker may not", () => {
  const onlyReserve = view({ sample: hostSample({ availableBytes: 2 * GB + FLOOR }) });
  for (const role of ["writer", "verifier", "publish", "decide"]) assert.deepEqual(admit({ role, keys: [] }, onlyReserve, BUSY), { start: true, claim: { memoryBytes: 1.5 * GB, tokens: 1 } }, role);
  for (const role of ["worker", "round"]) assert.match(waitOf(admit({ role, keys: [] }, onlyReserve, BUSY)), /^waits for memory: .*, 0\.0 GB free/, role);
});

test("HEY-338: a wait records what of the host it is short of, and a pressed host its first pressed resource", () => {
  const onOf = (answer: ReturnType<typeof admit>) => ("wait" in answer ? answer.on : "started");
  const pressedOn = (...resources: ("cpu" | "memory" | "io")[]) => onOf(admit(WORKER, view({ state: { state: "pressure", why: "w", quiet: 0, pressedOn: resources } }), BUSY));
  assert.deepEqual([pressedOn("io", "cpu"), pressedOn("io", "memory"), pressedOn("io"), pressedOn()], ["load", "memory", "disk", undefined]);
  const onlyMemory = admit(WORKER, hostWithAvailable(3 * GB), BUSY);
  assert.equal(onOf(onlyMemory), "memory");
});

const LIVE_FIRST: UnderWay = { runs: 2, claims: [] };
const CLAIMED_FIRST: UnderWay = { runs: 1, claims: [{ memoryBytes: GB, tokens: 1, at: 0 }] };
const ONE_CORE_SHORT_OF_CPU = "waits for CPU: needs 1 core (learnt from the last 5 worker runs), 0 free";

/** A calm 16-core host, its worker kind learnt at half a core, where a fixed lease of 13 jobs and one live run leave only the reserve free, with `over` in place of what it names. */
const onlyReserveFree = (over: Readonly<ViewOverrides> = {}): HostView => view({ sample: hostSample({ load: 14 }), peaks: LIGHT, ledger: [reading(13)], ...over });

test("HEY-431: a one-core worker starts on a core of the reserve while a lease holds all but the reserve", () => {
  assert.deepEqual(admit(WORKER, onlyReserveFree(), BUSY), { start: true, claim: { memoryBytes: Math.ceil(1.2 * GB), tokens: 1 } });
});

test("HEY-431: a second one-core worker waits, whether the first is a live run or a claim, and is told the reserve is partly used", () => {
  const wait = `${ONE_CORE_SHORT_OF_CPU}; no core even with the reserve: 1 of the 2 cores kept for short work is free, and a long start takes one only when all are`;
  for (const underWay of [LIVE_FIRST, CLAIMED_FIRST]) assert.deepEqual(admit(WORKER, onlyReserveFree(), underWay), { wait, brief: "needs 1 core", on: "load" });
});

test("HEY-431: a one-core worker is told how many of the reserve's cores are free when none is", () => {
  const wait = waitOf(admit(WORKER, onlyReserveFree(), { runs: 3, claims: [] }));
  assert.equal(wait, `${ONE_CORE_SHORT_OF_CPU}; no core even with the reserve: 0 of the 2 cores kept for short work are free, and a long start takes one only when all are`);
});

test("HEY-431: a host under pressure starts no one-core worker on the reserve", () => {
  const pressed = onlyReserveFree({ state: { state: "pressure", why: "memory some 12.0%", quiet: 0 } });
  assert.deepEqual(admit(WORKER, pressed, BUSY), { wait: "waits while the host is under pressure (memory some 12.0%)", brief: "host under pressure" });
});

const lentOnlyOnCalm = (is: string): string => `${ONE_CORE_SHORT_OF_CPU}; the 2 cores kept for short work are lent to a long start only on a calm host (the host is ${is})`;

test("HEY-431: a host that is busy or not judged yet lends no core of the reserve, and the wait says so", () => {
  const busyHost = onlyReserveFree({ state: BUSY_STATE });
  const unjudgedHost = onlyReserveFree({ state: null });
  assert.equal(waitOf(admit(WORKER, busyHost, BUSY)), lentOnlyOnCalm("busy"));
  assert.equal(waitOf(admit(WORKER, unjudgedHost, BUSY)), lentOnlyOnCalm("not judged yet"));
});

test("HEY-431: a three-core worker waits as before beside a free reserve", () => {
  const host = onlyReserveFree({ peaks: { "run:worker:a/": [{ memoryBytes: GB, cores: 2.4, at: 0 }] } });
  assert.equal(waitOf(admit(WORKER, host, BUSY)), "waits for CPU: needs 3 cores (learnt from the last 1 worker run), 0 free; 2 cores and 2.0 GB kept for short work");
});

test("HEY-431: a worker whose one core is only assumed takes none of the reserve", () => {
  const wait = waitOf(admit(WORKER, onlyReserveFree({ peaks: {} }), BUSY));
  assert.equal(wait, "waits for CPU: needs 1 core (assumed: no worker run of its kind has been measured), 0 free; 2 cores and 2.0 GB kept for short work");
});

test("HEY-431: a one-core worker whose memory fits only with the memory reserve waits for memory", () => {
  const host = onlyReserveFree({ sample: hostSample({ load: 14, availableBytes: FLOOR + 2 * GB }) });
  assert.match(waitOf(admit(WORKER, host, BUSY)), /^waits for memory: /);
});

test("HEY-431: a round and a talk that need one core start on the reserve as a worker does", () => {
  for (const role of ["round", "talk"]) assert.ok("start" in admit({ ...WORKER, role }, onlyReserveFree(), BUSY), role);
});

/** A start of a one-core worker on a host of `cores` with only its reserve free, a lease holding `jobs`. */
function startOnCores(cores: number, jobs: number): ReturnType<typeof admit> {
  const host = onlyReserveFree({ sample: hostSample({ cores }), ledger: [reading(jobs)] });
  return admit(WORKER, host, BUSY);
}

test("HEY-431: an 8-core host lends one core of its reserve, and a 4-core host, which keeps one, lends none", () => {
  assert.ok("start" in startOnCores(8, 5));
  assert.equal(waitOf(startOnCores(4, 2)), `${ONE_CORE_SHORT_OF_CPU}; 1 core and 2.0 GB kept for short work`);
});

test("HEY-431: a CPU figure of nothing is one that was never measured, so it takes none of the reserve", () => {
  const unmeasured = onlyReserveFree({ peaks: { "run:worker:a/": [{ memoryBytes: GB, cores: 0, at: 0 }] } });
  assert.equal(waitOf(admit(WORKER, unmeasured, BUSY)), "waits for CPU: needs 1 core (learnt from the last 1 worker run), 0 free; 2 cores and 2.0 GB kept for short work");
});

test("HEY-431: a start that fits only in borrowed memory is not lent a core of the reserve", () => {
  const host = onlyReserveFree({ sample: hostSample({ load: 15 }), ledger: [reading(14, 40 * GB)] });
  assert.equal(waitOf(admit(WORKER, host, IDLE)), `${ONE_CORE_SHORT_OF_CPU}; 2 cores and 2.0 GB kept for short work`);
});

/** {@link onlyReserveFree} with an elastic lease that started with 13 jobs and now holds `jobs`. */
function besideElastic(jobs: number): HostView {
  return onlyReserveFree({ ledger: [{ ...reading(jobs), elastic: { startedJobs: 13, perJobBytes: GB } }] });
}

test("HEY-431: beside an elastic lease, a second one-core worker starts only once the lease has given a core back", () => {
  assert.ok("wait" in admit(WORKER, besideElastic(13), LIVE_FIRST));
  assert.ok("start" in admit(WORKER, besideElastic(12), LIVE_FIRST));
});

/** A calm view of five runs, each using `cores`, beside a lease of 11 cores. */
function fiveRuns(cores: number): HostView {
  const scopes = [1, 2, 3, 4, 5].map((run) => scopeSample({ unit: `agent-org-run-HEY_${run}`, scope: `${run}.scope`, bytes: GB, cores }));
  const ledger = [{ id: "l", unit: null, name: "test", jobs: 11, memoryBytes: GB, pid: 1, at: 0, baselineBytes: 0 }];
  return view({ ledger, sample: hostSample({ scopes }) });
}

test("HEY-446: a start sees the cores the live runs use, not one for each", () => {
  const under: UnderWay = { runs: 5, claims: [] };
  const [quiet, busy] = [admit(WORKER, fiveRuns(0.1), under), admit(WORKER, fiveRuns(1), under)];
  assert.ok("start" in quiet, waitOf(quiet));
  assert.match(waitOf(busy), /^waits for CPU/);
});

test("HEY-451: short work borrows the cores a confined load leaves idle, and none past a load whose share in use is not known", () => {
  const ledger = [{ id: "l", unit: null, name: "test", jobs: 16, memoryBytes: GB, pid: 1, at: 0, baselineBytes: 0 }];
  const borrowing = (inUse: number | undefined) => admit({ role: "reviewer", keys: [] }, view({ sample: hostSample({ load: 53.1, inUse }), ledger }), BUSY);
  assert.ok("start" in borrowing(0.3));
  assert.match(waitOf(borrowing(undefined)), /none idle to borrow \(load 53\.1 of 16 cores\)$/);
});

test("HEY-450: a round with one heavy peak is taken to need the default, and says why", () => {
  const heavy: Peaks = { "run:round:a/": [{ memoryBytes: 12 * GB, cores: 1, at: 0 }] };
  const answer = admit({ role: "round", keys: ["run:round:a/"] }, view({ peaks: heavy, sample: hostSample({ availableBytes: GB + FLOOR }) }), BUSY);
  assert.match(waitOf(answer), /^waits for memory: needs about 4\.0 GB \(assumed: fewer than 3 round runs of its kind have been measured\)/);
});
