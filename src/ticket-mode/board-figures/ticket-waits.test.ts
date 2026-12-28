// @ts-check
/** HEY-496: which tickets wait, each counted once, and the one bottleneck named */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { ask } from "./budget-figures.test.support.ts";
import { boardFigures } from "./figures.ts";
import type { BottleneckCase, FigureReads, WaitingRunArguments } from "./figures.types.ts";
import { BOTTLENECK } from "./ticket-waits.ts";

const NOW = 10_000_000;
const PULL = "https://github.com/o/r/pull/1";

/** A queued ticket `A` with `over`. */
function held(over: Partial<Entry>): Entry {
  return entry("A", over);
}

/** A queued ticket `key` that nothing holds, with `over` in place of what it names. */
function entry(key: string, over: Partial<Entry> = {}): Entry {
  return { ticket: { key, title: "t", description: "d" } as Entry["ticket"], repos: [], model: "sonnet", effort: "high", phase: "queued", queuedAt: 0, blockers: [], blockersReadAt: NOW, paths: [], ...over } as Entry;
}

const blockers = [{ key: "HEY-1", state: "started", status: "In Progress" }] as unknown as Entry["blockers"];

/** The tickets of `entries` that wait on a ticket, and outside the board, with the queue changed by `over`. */
function waitsOf(entries: Entry[], over: Partial<Queue> = {}): [number?, number?] {
  const queue = { entries, ...over };
  return [figure("atomaut_tickets_waiting_on_tickets", queue), figure("atomaut_tickets_waiting_outside", queue)];
}

/** The figure `name` of a queue changed by `queue`, with the reads changed by `over`. */
function figure(name: string, queue: Partial<Queue>, over: Partial<FigureReads> = {}): number | undefined {
  const reads: FigureReads = { queue: { entries: [], max: 8, paused: false, ...queue }, now: NOW, load: 1, cores: 16, reviewing: 0, isStartShut: false, host: undefined, waits: [], earlier: new Map(), ...over };
  return boardFigures("h", reads).find((sample) => sample.labels.__name__ === name)?.value;
}

/** A run's record of the pull request it opened. */
const opened = [{ url: PULL }] as unknown as Entry["opened"];

/** The run of ticket `key` in the batch `b`, which waits on the batch's pull request. */
function member(key: string): Entry {
  return waitingRun(key, [onPull(PULL)], { batch: "b", opened });
}

/** A run of ticket `key` that sits in a wait on `waits`, or on none declared, with `over` in place of what it names. */
function waitingRun(...[key, waits, over = {}]: WaitingRunArguments): Entry {
  return entry(key, { phase: "running", working: { reason: "r", at: 0, waiting: true, waits } as Entry["working"], ...over });
}

const holder = entry("B", { phase: "running", opened });
const onTicket = { kind: "ticket", key: "B", until: "done" };
const onPull = (url: string): unknown => ({ kind: "pullRequest", url, until: "merged" });

const handedBack = { kind: "needs-human", reason: "r" } as Entry["outcome"];

const ON_TICKETS: readonly (readonly [string, Entry[]])[] = [
  ["a queued ticket with a blocker", [entry("A", { blockers })]],
  ["a queued ticket behind another on the same files", [entry("A", { paths: ["a"], repos: ["o/r"] }), entry("C", { phase: "running", paths: ["a"], repos: ["o/r"] })]],
  ["the second of two queued tickets on the same files", [entry("A", { paths: ["a"], repos: ["o/r"] }), entry("C", { paths: ["a"], repos: ["o/r"] })]],
  ["a run waiting on a ticket", [waitingRun("A", [onTicket])]],
  ["a run waiting on a pull request of another ticket", [waitingRun("A", [onPull(PULL)]), holder]],
  ["a finished run the planner holds for a ticket", [held({ phase: "finished", outcome: handedBack, waitingOnTicket: { key: "B", reason: "r", since: 0 } })]],
  ["a run waiting on a ticket and a CI run", [waitingRun("A", [{ kind: "ciRun", repository: "o/r", runId: 1 }, onTicket])]],
];

for (const [name, entries] of ON_TICKETS) {
  test(`HEY-496: ${name} is counted once, as waiting on a ticket`, () => {
    assert.deepEqual(waitsOf(entries), [1, 0]);
  });
}

test("HEY-496: a blocked ticket of a paused queue still waits on a ticket", () => {
  assert.deepEqual(waitsOf([entry("A", { blockers })], { paused: true }), [1, 0]);
});

const OUTSIDE: readonly (readonly [string, Entry])[] = [
  ["a fleet job", waitingRun("A", [{ kind: "fleetJob", id: "j" }])],
  ["a fleet lease", waitingRun("A", [{ kind: "fleetLease", name: "l" }])],
  ["a CI run", waitingRun("A", [{ kind: "ciRun", repository: "o/r", runId: 1 }])],
  ["a pull request of no other ticket", waitingRun("A", [onPull("https://github.com/o/r/pull/9")])],
  ["its own pull request", waitingRun("A", [onPull(PULL)], { opened })],
  ["a session ask", waitingRun("A", [{ kind: "session", ask: "a" }])],
  ["background work", waitingRun("A")],
];

for (const [name, run] of OUTSIDE) {
  test(`HEY-496: a run waiting on ${name} waits outside the board`, () => {
    assert.deepEqual(waitsOf([run]), [0, 1]);
  });
}

test("HEY-496: a run on a dialog question, whatever its note declared, and one that works, are in neither figure", () => {
  const asking = [waitingRun("C", [onTicket], { waiting: true }), waitingRun("D", [{ kind: "ciRun", repository: "o/r", runId: 1 }], { waiting: true })];
  assert.deepEqual(waitsOf([entry("A", { phase: "running", waiting: true }), entry("B", { phase: "running" }), ...asking]), [0, 0]);
});

test("HEY-496: a finished ticket whose old note still says waiting is in neither figure", () => {
  assert.deepEqual(waitsOf([waitingRun("A", [onTicket], { phase: "finished" })]), [0, 0]);
});

test("HEY-496: a batch that waits on its own pull request waits outside the board", () => {
  assert.deepEqual(waitsOf([member("A"), member("C")]), [0, 2]);
});

test("HEY-496: a run its pull requests settled waits on no ticket, whatever it was marked", () => {
  const settled = held({ phase: "finished", outcome: { kind: "ready-pr", reason: "r", prs: opened } as unknown as Entry["outcome"], pullStates: { [PULL]: "merged" }, waitingOnTicket: { key: "B", reason: "r", since: 0 } });
  assert.deepEqual(waitsOf([settled]), [0, 0]);
});

const short = (waitedMs: number): Partial<FigureReads> => ({ waits: [ask({ freeJobs: 0, waitedMs })] });
const onFit = (on: "load" | "memory" | "disk"): Partial<Entry> => ({ fitWait: { wait: "w", brief: "b", on } });

const BOTTLENECKS: readonly BottleneckCase[] = [
  { name: "a command that has waited 60 s for cores", code: BOTTLENECK.cores, reads: short(60_000) },
  { name: "a ticket short of processor", code: BOTTLENECK.cores, entries: [held(onFit("load"))], queue: { max: 0 } },
  { name: "a wait of 59 s for cores and nothing queued", code: BOTTLENECK.noWork, reads: short(59_999) },
  { name: "a long wait for memory and nothing queued", code: BOTTLENECK.noWork, reads: { waits: [ask({ waitedMs: 60_000 })] } },
  { name: "every slot taken, beside a blocked ticket", code: BOTTLENECK.slots, entries: [entry("A"), entry("C", { blockers })], queue: { max: 0 } },
  { name: "a paused queue", code: BOTTLENECK.other, entries: [entry("A")], queue: { paused: true } },
  { name: "a host short of memory, beside a blocked ticket", code: BOTTLENECK.other, entries: [held(onFit("memory")), entry("C", { blockers })] },
  { name: "a disk under pressure", code: BOTTLENECK.other, entries: [held(onFit("disk"))] },
  { name: "a blocked ticket, beside one the board holds", code: BOTTLENECK.tickets, entries: [entry("A", { blockers }), entry("C", { sessionWait: "s" })] },
  { name: "a ticket the board holds", code: BOTTLENECK.other, entries: [held({ sessionWait: "s" })] },
  { name: "a ticket that starts on the next pass", code: BOTTLENECK.nothing, entries: [entry("A")] },
];

for (const { name, code, entries = [], queue, reads } of BOTTLENECKS) {
  test(`HEY-496: ${name} names bottleneck ${code}`, () => {
    assert.equal(figure("atomaut_bottleneck", { entries, ...queue }, reads), code);
  });
}
