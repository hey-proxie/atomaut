/**
 * HEY-523: what a filled ticket's start gives way to, one condition at a time
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import type { Lease, WaitingAsk } from "../jobserver/index.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent, logOf, RUN_LOG_MAX } from "../queue/run-log.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { isFilledRun, isFilledTicket } from "./filled.ts";
import { givesWayTo } from "./give-way.ts";
import type { FleetHeld, GiveWayWorld } from "./give-way.types.ts";

const BY_FILL = { by: "board", reason: "idle-fill" } as const;
const queuedEvent = (mark: Record<string, unknown> = {}): RunEvent => ({ at: 1, kind: "queued", model: "sonnet", effort: "high", planFirst: false, ...mark }) as RunEvent;
const entryOf = (key: string, more: Record<string, unknown> = {}): Entry => ({ ticket: { key }, phase: "queued", queuedAt: 1, ...more }) as unknown as Entry;

/** A queue of `entries`, where the keys of `filled` were queued by the idle fill and the others by a person. */
const queueOf = (entries: readonly Entry[], filled: readonly string[] = ["F-1", "F-2"]): Queue =>
  ({ entries, runLog: Object.fromEntries(entries.map(({ ticket }) => [ticket.key, [queuedEvent(filled.includes(ticket.key) ? BY_FILL : {})]])) }) as unknown as Queue;

const lease: Lease = { id: "l", unit: runUnitName("P-1"), name: "reading", jobs: 1, memoryBytes: 1, pid: 1, at: 0, baselineBytes: 0 };
const ask: WaitingAsk = { name: "reading", unit: runUnitName("P-1"), since: 0, waitedMs: 0, reason: "r" };

const candidate = entryOf("F-1");
const blockedBy = (key: string) => ({ blockers: [{ key, status: "Todo", state: "unstarted" }] });

/** What `F-1` gives way to beside `others`, on a world that `more` changes, where the keys of `filled` were queued by the fill. */
function answer(others: readonly Entry[], more: Partial<GiveWayWorld> = {}, filled?: readonly string[]): string | null {
  return givesWayTo(candidate, { queue: queueOf([candidate, ...others], filled), ledger: [], waiting: [], fleet: () => ({ leases: [] }), admitted: new Set(), ...more });
}

/** What the filled `run` gives way to beside one queued ticket of a person. */
function besideAPersons(run: Entry): string | null {
  const queue = queueOf([run, entryOf("P-1")]);
  return givesWayTo(run, { queue, ledger: [], waiting: [], fleet: () => ({ leases: [] }), admitted: new Set() });
}

testEach("HEY-523: which tickets are filled, by the newest queueing", [
  { name: "a person's", events: [queuedEvent()], filled: false },
  { name: "the idle fill's", events: [queuedEvent(BY_FILL)], filled: true },
  { name: "the operator run's", events: [queuedEvent({ by: "board", reason: "operator" })], filled: true },
  { name: "unblocked, no finding", events: [queuedEvent({ by: "board", reason: "unblocked" })], filled: false },
  { name: "unblocked finding", events: [queuedEvent({ by: "board", reason: "unblocked", finding: true })], filled: true },
  { name: "the fill's, queued again by a person", events: [queuedEvent(BY_FILL), queuedEvent()], filled: false },
], ({ events, filled }) => {
  assert.equal(isFilledTicket({ entries: [], runLog: { "F-1": events } } as unknown as Queue, "F-1"), filled);
});

test("HEY-523: a batch is filled only when all its tickets are", () => {
  const members = [entryOf("F-1", { batch: "b" }), entryOf("P-1", { batch: "b" })];
  assert.equal(isFilledRun(queueOf(members), members[0]!), false);
  assert.equal(isFilledRun(queueOf(members, ["F-1", "P-1"]), members[0]!), true);
});

testEach("HEY-523: a person's ticket holds a filled one while it is queued, runs, or holds the host's work", [
  { name: "queued", other: entryOf("P-1"), more: {}, line: "gives way to P-1, which is queued" },
  { name: "queued and held by something", other: entryOf("P-1", { sessionWait: "a session holds it" }), more: {}, line: "gives way to P-1, which is queued" },
  { name: "starting", other: entryOf("P-1", { phase: "starting" }), more: {}, line: "gives way to P-1, which runs" },
  { name: "running in its slot", other: entryOf("P-1", { phase: "running" }), more: {}, line: "gives way to P-1, which runs" },
  { name: "a freed slot and a budget lease", other: entryOf("P-1", { phase: "running", working: { slotFreedAt: 1 } }), more: { ledger: [lease] }, line: "gives way to P-1, which runs \"reading\" under the budget" },
  { name: "finished with a budget lease", other: entryOf("P-1", { phase: "finished" }), more: { ledger: [lease] }, line: "gives way to P-1, which runs \"reading\" under the budget" },
  { name: "a waiting ask", other: entryOf("P-1", { phase: "finished" }), more: { waiting: [ask] }, line: "gives way to P-1, which waits for cores for \"reading\"" },
  { name: "a fleet lease by its label", other: entryOf("P-1", { phase: "finished" }), more: { fleet: () => ({ leases: [{ holder: "fleet-jobs:fj-1", kind: "capture", label: "P-1", boxes: 1 }] }) }, line: "gives way to P-1, which holds a lease of the fleet" },
  { name: "a fleet lease by its holder", other: entryOf("P-1", { phase: "finished" }), more: { fleet: () => ({ leases: [{ holder: "P-1", kind: "capture", label: "x", boxes: 1 }] }) }, line: "gives way to P-1, which holds a lease of the fleet" },
  { name: "a fleet job that has not ended", other: entryOf("P-1", { phase: "running", working: { slotFreedAt: 1, waits: [{ kind: "fleetJob", id: "fj-1" }] } }), more: {}, line: "gives way to P-1, which waits on a job of the fleet" },
], ({ other, more, line }) => {
  assert.equal(answer([other], more), line);
});

testEach("HEY-523: what holds no filled ticket", [
  { name: "a finished run with nothing", other: entryOf("P-1", { phase: "finished" }) },
  { name: "a run that freed its slot and only waits", other: entryOf("P-1", { phase: "running", working: { slotFreedAt: 1, waits: [{ kind: "ciRun", repository: "a/b", runId: 1 }] } }) },
  { name: "a fleet job that ended", other: entryOf("P-1", { phase: "running", working: { slotFreedAt: 1, waits: [{ kind: "fleetJob", id: "fj-1" }], ended: [{ kind: "fleetJob", id: "fj-1" }] } }) },
  { name: "another filled ticket that only waits its turn", other: entryOf("F-2") },
], ({ other }) => {
  assert.equal(answer([other]), null);
});

test("HEY-523: a lease of a shell, and a fleet lease that names no ticket on the board, hold nothing", () => {
  const shell = { ...lease, unit: null };
  assert.equal(answer([entryOf("P-1", { phase: "finished" })], { ledger: [shell], fleet: () => ({ leases: [{ holder: "x", kind: "maintain", label: "OTHER-9", boxes: 1 }] }) }), null);
});

testEach("HEY-523: a filled ticket waits for another that is under way", [
  { name: "starting", other: entryOf("F-2", { phase: "starting" }), more: {} },
  { name: "running in its slot", other: entryOf("F-2", { phase: "running" }), more: {} },
  { name: "slot freed, holding a budget lease", other: entryOf("F-2", { phase: "running", working: { slotFreedAt: 1 } }), more: { ledger: [{ ...lease, unit: runUnitName("F-2") }] } },
  { name: "slot freed, waiting for cores", other: entryOf("F-2", { phase: "running", working: { slotFreedAt: 1 } }), more: { waiting: [{ ...ask, unit: runUnitName("F-2") }] } },
  { name: "admitted in this pass", other: entryOf("F-2"), more: { admitted: new Set(["F-2"]) } },
], ({ other, more }) => {
  assert.equal(answer([other], more), "waits for F-2, which the board also queued: one at a time");
});

test("HEY-523: a filled watcher that only waits for a clock holds no other filled ticket, and a person's queued ticket still does", () => {
  const watcher = entryOf("F-2", { phase: "running", working: { slotFreedAt: 1, waitingOn: "2027-01-02" } });
  assert.equal(answer([watcher]), null);
  assert.equal(answer([watcher, entryOf("P-1")]), "gives way to P-1, which is queued");
});

test("HEY-523: the other tickets of a filled batch do not hold it", () => {
  const first = entryOf("F-1", { batch: "b" });
  const queue = queueOf([first, entryOf("F-2", { batch: "b" })]);
  assert.equal(givesWayTo(first, { queue, ledger: [], waiting: [], fleet: () => ({ leases: [] }), admitted: new Set(["b"]) }), null);
});

test("HEY-523: the first in queue order is the one named", () => {
  assert.equal(answer([entryOf("P-2"), entryOf("P-1")]), "gives way to P-2, which is queued");
});

testEach("HEY-523: a queued ticket that waits on a filled one, directly or through another, holds none, since neither might start", [
  { name: "directly", others: [entryOf("P-1", blockedBy("F-1"))], line: null },
  { name: "through another", others: [entryOf("P-2", blockedBy("P-1")), entryOf("P-1", blockedBy("F-1"))], line: null },
  { name: "on another filled ticket, so two such tickets cannot hold each other for ever", others: [entryOf("P-1", blockedBy("F-1")), entryOf("P-2", blockedBy("F-2")), entryOf("F-2")], line: null },
  { name: "not at all, in a circle of two", others: [entryOf("P-1", blockedBy("P-2")), entryOf("P-2", blockedBy("P-1"))], line: "gives way to P-1, which is queued" },
], ({ others, line }) => {
  assert.equal(answer(others), line);
});

testEach("HEY-523: what is not new work starts as before", [
  { name: "a round", more: { review: [] } },
  { name: "a Decisions round", more: { review: [], decisions: true } },
  { name: "a talk session", more: { talk: true } },
  { name: "an interrupted run", more: { interruptedAt: 1 } },
], ({ more }) => {
  assert.equal(besideAPersons(entryOf("F-1", more)), null);
});

test("HEY-523: a later plan step gives way, and a person's ticket gives way to nothing", () => {
  assert.equal(besideAPersons(entryOf("F-1", { steps: [{}] })), "gives way to P-1, which is queued");
  assert.equal(answer([entryOf("P-1")], {}, []), null);
});

test("HEY-523: the fleet's leases are asked only when nothing else holds the ticket, and unknown ones hold it", () => {
  let asked = 0;
  const unread = (): FleetHeld => {
    asked += 1;
    return { unread: "the fleet's leases are not read yet" };
  };
  assert.equal(answer([entryOf("P-1")], { fleet: unread }), "gives way to P-1, which is queued");
  assert.equal(asked, 0);
  assert.equal(answer([], { fleet: unread }), "gives way: the fleet's leases are not read yet");
});

/** The times of the log of `F-1` after `resumed` events follow `first`, at 2 and on. */
function timesAfter(first: readonly RunEvent[], resumed: number): number[] {
  let queue = { entries: [], runLog: { "F-1": first } } as unknown as Queue;
  for (let at = 2; at < 2 + resumed; at += 1) queue = logEvent(queue, "F-1", { at, body: { kind: "resumed" } });
  return logOf(queue, "F-1").map(({ at }) => at);
}

const timesFrom = (from: number, length: number): number[] => Array.from({ length }, (_, index) => from + index);

testEach("HEY-523: the trim of a long log keeps the newest queueing, once, and drops the oldest of the rest", [
  { name: "an old one stays first", first: [queuedEvent(BY_FILL)], resumed: RUN_LOG_MAX + 1, times: [1, ...timesFrom(4, RUN_LOG_MAX - 1)] },
  { name: "one trim drops exactly one event", first: [queuedEvent(BY_FILL)], resumed: RUN_LOG_MAX, times: [1, ...timesFrom(3, RUN_LOG_MAX - 1)] },
  { name: "a recent one is not repeated", first: [{ at: 0, kind: "resumed" } as RunEvent, queuedEvent(BY_FILL)], resumed: 3, times: timesFrom(0, 5) },
  { name: "a log with none is trimmed as before", first: [], resumed: RUN_LOG_MAX + 1, times: timesFrom(3, RUN_LOG_MAX) },
], ({ first, resumed, times }) => {
  assert.deepEqual(timesAfter(first, resumed), times);
});

test("HEY-523: a ticket with no queueing on record is not filled", () => {
  assert.equal(isFilledTicket({ entries: [] } as unknown as Queue, "F-1"), false);
});

testEach("HEY-523: what else holds no filled ticket", [
  { name: "a blocker that is not on the board, which still leaves the ticket queued", other: entryOf("P-1", { blockers: [{ key: "GONE-1", status: "Todo", state: "unstarted" }] }), line: "gives way to P-1, which is queued" },
  { name: "a finished run whose note still names a fleet job", other: entryOf("P-1", { phase: "finished", working: { waits: [{ kind: "fleetJob", id: "fj-1" }] } }), line: null },
  { name: "a run that freed its slot and waits in words", other: entryOf("P-1", { phase: "running", working: { slotFreedAt: 1, waitingOn: "a review" } }), line: null },
], ({ other, line }) => {
  assert.equal(answer([other]), line);
});

test("HEY-523: a fleet lease that names another filled ticket holds nothing", () => {
  const leases = [{ holder: "fleet-jobs:fj-1", kind: "capture", label: "F-2", boxes: 1 }];
  assert.equal(answer([entryOf("F-2")], { fleet: () => ({ leases }) }), null);
});

test("HEY-523: the first step after planning gives way", () => {
  const planned = entryOf("F-1", { ticket: { key: "F-1", priority: 1 }, planned: true });
  assert.equal(besideAPersons(planned), "gives way to P-1, which is queued");
});
