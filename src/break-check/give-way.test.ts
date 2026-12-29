/** HEY-575: between runs of the tests a check gives its slot and lease to a run that waits, takes them again and goes on, with made-up waiters, slot, lease and clock */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { holdSuiteSlot } from "../suite-slots/suite-slot-hold-program.ts";
import { recordWaiting, startTimeOf, WAITING_PREFIX } from "../suite-slots/suite-slot-record.ts";
import type { JobserverClient, WaitingAsk } from "../ticket-mode/jobserver/index.types.ts";
import type { HandoverPart, MadeUpBoard, MadeUpCheck, MadeUpCores } from "./give-way.test.types.ts";
import { gateOf, gaveWayNotes } from "./give-way.ts";
import type { RunsEnded, Waits } from "./give-way.types.ts";
import { leaseOf, slotOf, whoWaits } from "./give-way-board.ts";
import { heldBy } from "./held-cores.ts";
import type { Fault, Run, RunEnd, RunRequest } from "./index.types.ts";
import { runClock } from "./run-clock.ts";
import { runTrials } from "./trials.ts";

const WAITER: Waits = { key: "slot 7 1", name: "check:changed (HEY-557)" };
const ENDED: RunEnd = { stopped: null, report: null, wallMs: 1 };
const REQUEST: RunRequest = { job: 0, files: ["a.test.ts"], fault: null, timeLimitMs: null, bail: false };
const MINUTE = 60_000;

const calledOff = (): void => {};
const isNotShared = (): boolean => false;
const neverTimed = () => calledOff;
/** The parts of a handover that a stop ends where they are. */
const WAITED_FOR: ReadonlySet<HandoverPart> = new Set(["look", "resume", "take"]);

test("HEY-575: a waiting run gets the slot and the lease after the runs under way end, before any other starts", async () => {
  const { world, gate } = madeUp();
  const ends: RunsEnded[] = [];
  const run = gate.around(async (request) => {
    world.events.push(`start ${request.job}`);
    await new Promise<void>((end) => void ends.push(end));
    world.events.push(`end ${request.job}`);
    return ENDED;
  });
  const first = run(REQUEST);
  await settled();
  world.waiters = [WAITER];
  const second = run({ ...REQUEST, job: 1 });
  await settled();
  assert.deepEqual(world.events, ["start 0"], "nothing is given up while a run is under way");
  ends[0]();
  await settled();
  assert.deepEqual(world.events, ["start 0", "end 0", "release", "shrink", "park", "resume", "take", "start 1"]);
  ends[1]();
  await Promise.all([first, second]);
});

test("HEY-575: it says who it gives way to and how far it is, and the report says how often and how long", async () => {
  const { world, gate, run } = madeUp({ backMs: 74_000 });
  assert.deepEqual([gaveWayNotes(), gaveWayNotes(gate.gaveWay())], [[], []]);
  world.waiters = [WAITER];
  await run(REQUEST);
  assert.deepEqual(world.said, ["break-check: gives way to check:changed (HEY-557)", "break-check: goes on after 74 s, 3 of 60 done"]);
  assert.deepEqual(gaveWayNotes(gate.gaveWay()), ["It gave way to other runs once, for 74 s in all."]);
  assert.deepEqual(gaveWayNotes({ times: 2, ms: 3000 }), ["It gave way to other runs 2 times, for 3 s in all."]);
});

test("HEY-575: with nobody waiting nothing is given up", async () => {
  const { world, run } = madeUp();
  await run(REQUEST);
  assert.deepEqual(world.events, ["run"]);
});

test("HEY-575: after the handover the next fault is the one that was next, and none is tried twice", async () => {
  const faults = [1, 2, 3, 4].map((line): Fault => ({ file: "a.ts", line, words: `fault ${line}`, start: line, end: line + 1, text: "x" }));
  const { world, gate } = madeUp();
  const tried: number[] = [];
  const run = gate.around(async ({ fault }) => {
    if (fault !== null) tried.push(fault.line);
    if (fault?.line === 2) world.waiters = [WAITER];
    return { ...ENDED, report: { tests: [{ testPath: "a.test.ts", fullName: "a", status: "pass" }] } };
  });
  const results = await runTrials({ faults, tests: { "a.ts": [{ test: "a.test.ts", distance: 0 }] }, jobs: 1, deadline: Infinity, now: () => 0, run });
  assert.ok(world.events.includes("release"));
  assert.deepEqual(tried, [1, 2, 3, 4]);
  assert.equal(results.tried.length, 4);
});

test("HEY-575: one that is not served in 60 seconds is passed over from then on", async () => {
  const { world, run } = madeUp({ stays: true });
  world.waiters = [WAITER];
  await run(REQUEST);
  assert.equal(world.time, MINUTE);
  await run(REQUEST);
  assert.equal(world.events.filter((event) => event === "release").length, 1);
  world.waiters = [WAITER, { key: "slot 8 1", name: "another" }];
  await run(REQUEST);
  assert.equal(world.said.at(-2), "break-check: gives way to another");
});

test("HEY-575: after 15 minutes in all a new waiter is not given way to, and every fault left is tried", async () => {
  const faults = [1, 2, 3, 4, 5].map((line): Fault => ({ file: "a.ts", line, words: `fault ${line}`, start: line, end: line + 1, text: "x" }));
  const { world, gate } = madeUp({ backMs: 8 * MINUTE });
  let waiter = 0;
  const run = gate.around(async () => {
    world.waiters = [{ key: `slot ${(waiter += 1)} 1`, name: `waiter ${waiter}` }];
    return { ...ENDED, report: { tests: [{ testPath: "a.test.ts", fullName: "a", status: "pass" }] } };
  });
  const results = await runTrials({ faults, tests: { "a.ts": [{ test: "a.test.ts", distance: 0 }] }, jobs: 1, deadline: Infinity, now: () => 0, run });
  assert.equal(gate.gaveWay().times, 2);
  assert.deepEqual(results.tried.map(({ outcome }) => outcome.kind), Array.from({ length: 5 }, () => "not-caught"));
  assert.equal(world.said.filter((line) => line.includes("15 minutes in all")).length, 1);
  assert.equal(world.said.at(-1), "break-check: has given way for 15 minutes in all, so it finishes without giving way again");
});

test("HEY-575: a way back that takes longer than 3 minutes, or than 15, still ends with the run made", async () => {
  for (const backMs of [4 * MINUTE, 40 * MINUTE]) await assertRunMadeAfter(backMs);
});

/** A check whose way back takes `backMs` makes its run, and holds its slot again. */
async function assertRunMadeAfter(backMs: number): Promise<void> {
  const { world, run, ran } = madeUp({ backMs });
  world.waiters = [WAITER];
  assert.deepEqual(await run(REQUEST), ENDED);
  assert.equal(ran.length, 1);
  assert.equal(world.isSlotHeld, true);
}

/**
 * A check whose slot, lease and time are made up: `slot` and `lease` say which it has of its own, `parks` whether the board parks the lease, and `isShared` whether something else computes under it. `events` is what it did. A waiter in `waiters` is served when the
 * slot is released, unless it `stays`. `resume` takes `backMs`, and `during` is told of each part as it starts.
 */
function madeUp({ slot = true, lease = true, parks = true, stays = false, isShared = false, backMs = 0, during = () => {} }: MadeUpCheck = {}) {
  const world = { time: 0, waiters: [] as Waits[], events: [] as string[], said: [] as string[], isSlotHeld: slot, isParked: false };
  const stop = new AbortController();
  const step = (part: HandoverPart): void => {
    world.events.push(part);
    during(part);
    if (WAITED_FOR.has(part)) stop.signal.throwIfAborted();
  };
  const gate = gateOf({
    waiting: async () => [...world.waiters],
    slot: {
      isHeld: slot,
      release: async () => {
        step("release");
        world.isSlotHeld = false;
        if (!stays) world.waiters = [];
      },
      take: async () => {
        step("take");
        world.isSlotHeld = slot;
      },
    },
    lease: lease
      ? {
        isShared: () => isShared,
        park: async () => {
          step("park");
          world.isParked = parks;
          return parks;
        },
        resume: async () => {
          step("resume");
          world.time += backMs;
          world.isParked = false;
        },
        drop: () => void (world.isParked = false),
      }
      : null,
    shrink: async () => step("shrink"),
    clock: runClock(() => world.time, neverTimed),
    stop: stop.signal,
    say: (text) => void world.said.push(text),
    done: () => "3 of 60",
    now: () => world.time,
    pause: async (ms, ends) => {
      assert.equal(ends, stop.signal, "a stop ends the pause too");
      step("look");
      world.time += ms;
    },
  });
  const ran: RunRequest[] = [];
  const run: Run = gate.around(async (request) => {
    ran.push(request);
    world.events.push("run");
    return ENDED;
  });
  return { world, gate, run, ran, stop };
}

test("HEY-575: a stop during any part of the handover leaves no slot and no parked lease", async () => {
  for (const at of ["release", "shrink", "park", "look", "resume", "take"] satisfies HandoverPart[]) await assertStoppedAt(at);
});

/** A stop as the part `at` of a handover starts leaves neither a slot nor a parked lease. */
async function assertStoppedAt(at: HandoverPart): Promise<void> {
  const stops: AbortController[] = [];
  const stoppedAt: HandoverPart[] = [];
  const { world, run, stop } = madeUp({
    stays: at === "look",
    during: (part) => {
      if (part !== at) return;
      stoppedAt.push(part);
      stops[0].abort();
    },
  });
  stops.push(stop);
  world.waiters = [WAITER];
  await run(REQUEST);
  assert.deepEqual({ stoppedAt: stoppedAt[0], slot: world.isSlotHeld, parked: world.isParked }, { stoppedAt: at, slot: false, parked: false });
}

test("HEY-575: a handover that fails ends every run after it, with no parked lease left", async () => {
  const { world, run, ran } = madeUp({ during: (part) => { if (part === "take") throw new Error("no slot to be had"); } });
  world.waiters = [WAITER];
  await assert.rejects(run(REQUEST), /no slot to be had/);
  await assert.rejects(run(REQUEST), /no slot to be had/);
  assert.equal(ran.length, 0);
  assert.equal(world.isParked, false);
});

test("HEY-575: a lease the board will not park is kept, and the slot alone is given", async () => {
  const { world, run } = madeUp({ parks: false });
  world.waiters = [WAITER];
  await run(REQUEST);
  assert.deepEqual(world.events, ["release", "shrink", "park", "take", "run"]);
});

test("HEY-575: a lease that something else computes under is neither shrunk nor parked", async () => {
  const { world, run } = madeUp({ isShared: true });
  world.waiters = [WAITER];
  await run(REQUEST);
  assert.deepEqual(world.events, ["release", "take", "run"]);
});

test("HEY-575: with no lease the slot alone is given, and in a slot of a process above the lease alone", async () => {
  const alone = madeUp({ lease: false });
  alone.world.waiters = [WAITER];
  await alone.run(REQUEST);
  assert.deepEqual(alone.world.events, ["release", "take", "run"]);
  const below = madeUp({ slot: false });
  below.world.waiters = [WAITER];
  await below.run(REQUEST);
  assert.deepEqual(below.world.events, ["release", "shrink", "park", "resume", "take", "run"]);
});

test("HEY-575: with neither a slot nor a lease of its own there is no gate", async () => {
  const { world, run } = madeUp({ slot: false, lease: false });
  world.waiters = [WAITER];
  await run(REQUEST);
  assert.deepEqual(world.events, ["run"]);
});

test("HEY-575: only a slot that this process took is the check's own to give up", async () => {
  assert.equal(slotOf(async () => {}).isHeld, true);
  assert.equal(slotOf(await holdSuiteSlot({ label: "on a runner", env: { CI: "1" } })).isHeld, false);
});

/** A board whose `waiting` asks are `asks`, counting the connections made. */
function board(asks: WaitingAsk[]) {
  const made = { connections: 0 };
  const connect = async () => {
    made.connections += 1;
    return { budget: async () => ({ waiting: asks }), [Symbol.dispose]: () => {} } as unknown as JobserverClient;
  };
  return { made, connect };
}

const ask = (waitedMs: number): WaitingAsk => ({ name: `ask of ${waitedMs}`, unit: null, since: 5, waitedMs, reason: "no cores" });

test("HEY-575: an ask of the board counts once it has waited 90 seconds, read at most every 5 seconds", async () => {
  const { made, connect } = board([ask(89_999), ask(90_000)]);
  let time = 0;
  const waiting = whoWaits({ slotFolder: null, connect, now: () => time });
  assert.deepEqual(await waiting(), [{ key: "ask ask of 90000 null 5", name: "ask of 90000" }]);
  time = 4999;
  await waiting();
  assert.equal(made.connections, 1);
  time = 5000;
  await waiting();
  assert.equal(made.connections, 2);
});

test("HEY-575: a live waiting record of the slot folder counts at once, and a board that does not answer adds nothing", async () => {
  const folder = temporaryDirectory("break-check-waiting-");
  recordWaiting({ dir: folder, pid: process.pid, began: 1, label: "another run", write: () => {} });
  const waiting = whoWaits({ slotFolder: folder, connect: async () => assert.fail("no board") });
  assert.deepEqual(await waiting(), [{ key: `slot ${process.pid} ${startTimeOf(process.pid)}`, name: "another run" }], `of ${WAITING_PREFIX}${process.pid}`);
});

/** A board for a lease: what was asked of it over each connection. The first is `lost` during `resume`, and the board `isAway` after it. */
function parking({ lost = false, isAway = false }: MadeUpBoard = {}) {
  const asked: string[] = [];
  let connections = 0;
  const connect = async () => {
    if (isAway && connections > 0) throw new Error("no board");
    const at = (connections += 1);
    const note = (what: string): void => void asked.push(`${what} on ${at}`);
    return {
      park: async () => {
        note("park");
        return { ok: true };
      },
      resume: async () => {
        note("resume");
        if (lost && at === 1) throw new Error("the connection closed");
        note("answered");
        return { ok: true };
      },
      close: () => note("close"),
    } as unknown as JobserverClient;
  };
  return { asked, connect };
}

test("HEY-575: the connection that parked the lease is open until resume has answered", async () => {
  const { asked, connect } = parking();
  const lease = leaseOf(7, connect, isNotShared);
  assert.equal(await lease.park(), true);
  await lease.resume(new AbortController().signal);
  assert.deepEqual(asked, ["park on 1", "resume on 1", "answered on 1", "close on 1"]);
});

test("HEY-575: a connection lost during the handover is made again, and with no board the check goes on", async () => {
  const again = parking({ lost: true });
  const lease = leaseOf(7, again.connect, isNotShared);
  await lease.park();
  await lease.resume(new AbortController().signal);
  assert.deepEqual(again.asked, ["park on 1", "resume on 1", "close on 1", "resume on 2", "answered on 2", "close on 2"]);
  const away = parking({ lost: true, isAway: true });
  const gone = leaseOf(7, away.connect, isNotShared);
  await gone.park();
  await gone.resume(new AbortController().signal);
  assert.deepEqual(away.asked, ["park on 1", "resume on 1", "close on 1"]);
});

test("HEY-575: a board that is away parks nothing, and a stop ends the way back", async () => {
  assert.equal(await leaseOf(7, async () => assert.fail("no board"), isNotShared).park(), false);
  const stop = new AbortController();
  stop.abort();
  const { asked, connect } = parking();
  await assert.rejects(leaseOf(7, connect, isNotShared).resume(stop.signal), { name: "AbortError" });
  assert.deepEqual(asked, []);
});

const settled = async (): Promise<void> => new Promise((done) => void setImmediate(done));

test("HEY-575: before it is parked a lease of 8 is told --jobs=1, and its full --jobs at the first ask after", async () => {
  const { asked, held } = leased({ jobs: 8, most: 8 });
  const first = await held.take();
  first.release();
  await settled();
  await held.shrink();
  assert.deepEqual(asked.at(-1), [0, 1]);
  assert.equal(held.cores(), 1);
  const next = await held.take();
  assert.deepEqual(asked.at(-1), [0, 8]);
  assert.equal(held.cores(), 8);
  next.release();
});

test("HEY-575: a fixed lease and one that named no --jobs are told nothing before they are parked", async () => {
  for (const setup of [{ isFixed: true }, { most: 0 }]) await assertToldNothing(setup);
});

async function assertToldNothing(setup: MadeUpCores): Promise<void> {
  const { asked, held } = leased(setup);
  await held.shrink();
  assert.deepEqual(asked, []);
  assert.equal(held.cores(), 4);
}

/** The cores of a lease of `jobs` that can use `most` (0 for none named), or a fixed one when `isFixed`: what the board was told. */
function leased({ jobs = 4, most = 4, isFixed = false }: MadeUpCores = {}) {
  const asked: Array<[number, number | undefined]> = [];
  const told = isFixed ? {} : { ATOMAUT_BUDGET_SHARE: JSON.stringify(most === 0 ? {} : { most }) };
  const held = heldBy({
    environment: { ATOMAUT_BUDGET_JOBS: String(jobs), ...told }, copies: 2, say: () => {},
    ask: async (running, named) => {
      asked.push([running, named]);
      return Math.min(jobs, named ?? jobs);
    },
  });
  return { asked, held };
}

const refusingBoard = async () => ({ park: async () => ({ ok: false }), close: () => {} }) as unknown as JobserverClient;

test("HEY-575: a park that the board refuses is said to be none", async () => {
  assert.equal(await leaseOf(7, refusingBoard, isNotShared).park(), false);
});
