/**
 * HEY-523, HEY-572: what a filled ticket's start gives way to, one condition at a time
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import type { Lease, WaitingAsk } from "../jobserver/index.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent, logOf, RUN_LOG_MAX } from "../queue/run-log.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { filledRunsOf, isFilledRun, isFilledTicket } from "./filled.ts";
import { giveWayReading,placeCheckOf } from "./give-way.ts";
import type { Asked, GiveWayWorld } from "./give-way.types.ts";

const BY_FILL = { by: "board", reason: "idle-fill" } as const;
const queuedEvent = (mark: Record<string, unknown> = {}): RunEvent => ({ at: 1, kind: "queued", model: "sonnet", effort: "high", planFirst: false, ...mark }) as RunEvent;
/** The ticket `key`, its blockers and plan read, so that only what `more` names holds it. */
const entryOf = (key: string, more: Record<string, unknown> = {}): Entry => ({ ticket: { key }, phase: "queued", queuedAt: 1, blockers: [], blockersReadAt: 100, paths: [], ...more }) as unknown as Entry;

/** A queue of `max` places holding `entries`, where the keys of `filled` were queued by the idle fill and the others by a person. */
const queueOf = (entries: readonly Entry[], filled: readonly string[] = ["F-1", "F-2"], max = 7): Queue =>
  ({ max, entries, runLog: Object.fromEntries(entries.map(({ ticket }) => [ticket.key, [queuedEvent(filled.includes(ticket.key) ? BY_FILL : {})]])) }) as unknown as Queue;

const lease: Lease = { id: "l", unit: runUnitName("P-1"), name: "reading", jobs: 1, memoryBytes: 1, pid: 1, at: 0, baselineBytes: 0 };
const ask: WaitingAsk = { name: "reading", unit: runUnitName("P-1"), since: 0, waitedMs: 0, reason: "r" };

const candidate = entryOf("F-1");
const blockedBy = (key: string) => ({ blockers: [{ key, status: "Todo", state: "unstarted" }] });

/** The world of `queue`, with nothing held or waited for, that `more` changes. */
const worldOf = (queue: Queue, more: Partial<GiveWayWorld> = {}): GiveWayWorld =>
  ({ queue, ledger: [], waiting: [], isFilled: filledRunsOf(queue), canPlace: placeCheckOf(queue, 100), asked: new Map(), kept: 0, ...more });

/** What `F-1` gives way to beside `others`, on a world that `more` changes, where the keys of `filled` were queued by the fill. */
function answer(others: readonly Entry[], more: Partial<GiveWayWorld> = {}, filled?: readonly string[]): string | null {
  return giveWayReading(worldOf(queueOf([candidate, ...others], filled), more))(candidate);
}

/** What the filled `run` gives way to beside one queued ticket of a person. */
function besideAPersons(run: Entry): string | null {
  const queue = queueOf([run, entryOf("P-1")]);
  const answerFor = giveWayReading(worldOf(queue));
  return answerFor(run);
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
  assert.equal(isFilledRun(queueOf(members), members[0]), false);
  assert.equal(isFilledRun(queueOf(members, ["F-1", "P-1"]), members[0]), true);
});

const memoryAsk: WaitingAsk = { ...ask, reason: "waits for memory: needs about 4.0 GB, 1.0 GB free" };
const refused = (on: "load" | "memory" | "disk" | undefined): Asked => new Map([["P-1", { wait: "w", brief: "w", ...(on !== undefined && { on }) }]]);
const waitedOn = (on: "load" | "memory" | "disk", more: Record<string, unknown> = {}) => entryOf("P-1", { fitWait: { wait: "w", brief: "w", on }, ...more });

testEach("HEY-572: a filled ticket gives way only for what it would take from a person's: cores, memory or a place", [
  { name: "a command that waits for cores", other: entryOf("P-1", { phase: "running" }), more: { waiting: [ask] }, line: 'gives way to P-1, which waits for cores for "reading"' },
  { name: "a command that waits for memory", other: entryOf("P-1", { phase: "running" }), more: { waiting: [memoryAsk] }, line: 'gives way to P-1, which waits for memory for "reading"' },
  { name: "a finished run's waiting command", other: entryOf("P-1", { phase: "finished" }), more: { waiting: [ask] }, line: 'gives way to P-1, which waits for cores for "reading"' },
  { name: "the first of a unit's asks", other: entryOf("P-1", { phase: "finished" }), more: { waiting: [memoryAsk, ask] }, line: 'gives way to P-1, which waits for memory for "reading"' },
  { name: "a start refused for cores in this pass", other: entryOf("P-1"), more: { asked: refused("load") }, line: "gives way to P-1, which waits for cores to start" },
  { name: "a start refused for memory in this pass", other: entryOf("P-1"), more: { asked: refused("memory") }, line: "gives way to P-1, which waits for memory to start" },
  { name: "a start that had no cores in the last pass", other: waitedOn("load"), more: {}, line: "gives way to P-1, which waits for cores to start" },
  { name: "a start that had no memory in the last pass", other: waitedOn("memory"), more: {}, line: "gives way to P-1, which waits for memory to start" },
  { name: "a start the disk held in the last pass", other: waitedOn("disk"), more: {}, line: "gives way to P-1, which waits for a place to start" },
  { name: "a start that could take a place", other: entryOf("P-1"), more: {}, line: "gives way to P-1, which waits for a place to start" },
], ({ other, more, line }) => {
  assert.equal(answer([other], more), line);
});

testEach("HEY-572: nothing else of a person's ticket holds a filled start", [
  { name: "a run in its slot", other: entryOf("P-1", { phase: "running" }), more: {} },
  { name: "a run that is starting", other: entryOf("P-1", { phase: "starting" }), more: {} },
  { name: "a held budget lease", other: entryOf("P-1", { phase: "running" }), more: { ledger: [lease] } },
  { name: "a fleet job", other: entryOf("P-1", { phase: "running", working: { slotFreedAt: 1, waits: [{ kind: "fleetJob", id: "fj-1" }] } }), more: {} },
  { name: "a queued ticket a session holds", other: entryOf("P-1", { sessionWait: "a session holds it" }), more: {} },
  { name: "a queued ticket a blocker holds", other: entryOf("P-1", blockedBy("GONE-1")), more: {} },
  { name: "a queued ticket that waits on a filled one", other: entryOf("P-1", blockedBy("F-1")), more: {} },
  { name: "a queued ticket whose plan could not be read", other: entryOf("P-1", { pathsFailure: "no plan" }), more: {} },
  { name: "a held ticket whose last wait was for cores", other: waitedOn("load", { sessionWait: "a session holds it" }), more: {} },
  { name: "a start this pass admitted, whatever its last wait said", other: waitedOn("load"), more: { asked: new Map([["P-1", null]]) } },
  { name: "a start this pass refused for the disk", other: waitedOn("load"), more: { asked: refused("disk") } },
  { name: "a start this pass refused for nothing named", other: entryOf("P-1"), more: { asked: refused(undefined) } },
  { name: "a finished run with nothing", other: entryOf("P-1", { phase: "finished" }), more: {} },
], ({ other, more }) => {
  assert.equal(answer([other], more), null);
});

test("HEY-572: a last wait that itself gave way says nothing of cores or memory", () => {
  const gave = entryOf("P-1", { sessionWait: undefined, fitWait: { wait: "w", brief: "w", on: "load", givesWay: true } });
  assert.equal(answer([gave]), "gives way to P-1, which waits for a place to start");
});

test("HEY-572: a held repository keeps a queued ticket from a place", () => {
  const person = entryOf("P-1", { paths: ["app:src/"], repos: [] });
  const queue = queueOf([candidate, person]);
  const held = { ...queue, repoHolds: { app: {} } } as unknown as Queue;
  assert.equal(giveWayReading(worldOf(queue))(candidate), "gives way to P-1, which waits for a place to start");
  assert.equal(giveWayReading(worldOf(held))(candidate), null);
});

test("HEY-572: files that another run holds keep a queued ticket from a place", () => {
  const paths = { paths: ["app:src/"] };
  const holder = entryOf("P-0", { phase: "running", ...paths });
  assert.equal(answer([entryOf("P-1", paths), holder]), null);
});

test("HEY-572: a queued ticket held for a round that did not fit has no place to take", () => {
  const round = entryOf("P-0", { review: [{ url: "https://github.com/o/r/pull/1" }], pullStates: {}, fitWait: { wait: "w", brief: "w", on: "disk" }, ticket: { key: "P-0", priority: 1 }, sessionWait: "a session holds it" });
  const person = entryOf("P-1");
  assert.equal(answer([person]), "gives way to P-1, which waits for a place to start");
  assert.equal(answer([round, person]), null);
});

test("HEY-572: a ticket that waits is named before one that only could take a place, whatever the queue order", () => {
  const waits = entryOf("P-2", { phase: "running" });
  assert.equal(answer([entryOf("P-1"), waits], { waiting: [{ ...ask, unit: runUnitName("P-2") }] }), 'gives way to P-2, which waits for cores for "reading"');
});

/** A pass over `count` tickets made its `reads`, one of each log, and `asked` about each person's place once. */
function assertOnceEach({ reads, asked }: ReturnType<typeof countedPass>, count: number): void {
  assert.deepEqual([reads.length, new Set(reads).size], [count, count]);
  assert.deepEqual([asked.length, new Set(asked).size], [count / 2, count / 2]);
}

/** A queue of `count` queued tickets, half of them a person's and half filled, and what a pass over it calls: each ticket's log, and the place question. */
function countedPass(count: number) {
  const keys = Array.from({ length: count }, (_, index) => (index % 2 === 0 ? `F-${index}` : `P-${index}`));
  const entries = keys.map((key) => entryOf(key, { sessionWait: "a session holds it" }));
  const { runLog = {} } = queueOf(entries, keys.filter((key) => key.startsWith("F-")));
  const reads: string[] = [];
  const asked: string[] = [];
  const queue = { max: 7, entries, runLog: new Proxy(runLog, { get: (log, key: string) => (reads.push(key), Reflect.get(log, key)) }) } as unknown as Queue;
  const answerFor = giveWayReading(worldOf(queue, { canPlace: (entry) => (asked.push(entry.ticket.key), false) }));
  for (const entry of entries) answerFor(entry);
  return { reads, asked };
}

test("HEY-572: a pass reads each ticket's log once and asks about each person's place once, so twice the queue costs at most twice the calls", () => {
  const [small, large] = [countedPass(20), countedPass(40)];
  assertOnceEach(small, 20);
  assertOnceEach(large, 40);
});

test("HEY-572: a finished ticket with nothing of the budget is not so much as read", () => {
  const entries = [candidate, entryOf("P-1", { phase: "finished" })];
  const queue = queueOf(entries);
  const isFilled = filledRunsOf(queue);
  const looked: string[] = [];
  giveWayReading(worldOf(queue, { isFilled: (entry) => (looked.push(entry.ticket.key), isFilled(entry)) }))(candidate);
  assert.deepEqual(looked, ["F-1"]);
});

/** The filled tickets `F-2` and on, `count` of them, running in their slots. */
const running = (count: number): Entry[] => Array.from({ length: count }, (_, index) => entryOf(`F-${index + 2}`, { phase: "running" }));

/** What `F-1` waits for beside `others`, where every `F-` key was queued by the fill, in a world that `changes`: its queue's `max` places, and anything else. */
function besideFilled(others: readonly Entry[], changes: Partial<GiveWayWorld & Pick<Queue, "max">> = {}): string | null {
  const { max = 7, ...more } = changes;
  const filled = [candidate, ...others].map(({ ticket }) => ticket.key).filter((key) => key.startsWith("F-"));
  return giveWayReading(worldOf(queueOf([candidate, ...others], filled, max), more))(candidate);
}

testEach("HEY-632: filled runs hold at most half of the places, rounded down and at least one", [
  { name: "1 place", max: 1, limit: 1 },
  { name: "2 places", max: 2, limit: 1 },
  { name: "3 places", max: 3, limit: 1 },
  { name: "7 places", max: 7, limit: 3 },
  { name: "8 places", max: 8, limit: 4 },
], ({ max, limit }) => {
  assert.match(besideFilled(running(limit), { max }) ?? "", new RegExp(`hold ${limit} of ${max} places?, and may hold ${limit}$`));
  assert.equal(besideFilled(running(limit - 1), { max }), null);
});

testEach("HEY-632: the line at the limit names the filled tickets to wait for", [
  { name: "one", count: 1, max: 2, line: "waits for F-2 to end: tickets the board queued hold 1 of 2 places, and may hold 1" },
  { name: "three", count: 3, max: 7, line: "waits for F-2, F-3 or F-4 to end: tickets the board queued hold 3 of 7 places, and may hold 3" },
  { name: "one place in all", count: 1, max: 1, line: "waits for F-2 to end: tickets the board queued hold 1 of 1 place, and may hold 1" },
], ({ count, max, line }) => {
  assert.equal(besideFilled(running(count), { max }), line);
});

testEach("HEY-632: a filled run counts while it holds a place", [
  { name: "starting", other: entryOf("F-2", { phase: "starting" }), more: {}, isCounted: true },
  { name: "running in its slot", other: entryOf("F-2", { phase: "running" }), more: {}, isCounted: true },
  { name: "admitted in this pass", other: entryOf("F-2"), more: { asked: new Map([["F-2", null]]) }, isCounted: true },
  { name: "only queued", other: entryOf("F-2"), more: {}, isCounted: false },
  { name: "slot freed, holding a budget lease", other: entryOf("F-2", { phase: "running", working: { slotFreedAt: 1 } }), more: { ledger: [{ ...lease, unit: runUnitName("F-2") }] }, isCounted: false },
], ({ other, more, isCounted }) => {
  assert.equal(besideFilled([other], { max: 2, ...more }) !== null, isCounted);
});

test("HEY-632: a filled batch counts once", () => {
  const batch = ["F-2", "F-3"].map((key) => entryOf(key, { batch: "b", phase: "running" }));
  assert.equal(besideFilled(batch, { max: 4 }), null);
  assert.match(besideFilled(batch, { max: 2 }) ?? "", /^waits for F-2 to end: .* hold 1 of 2 places/);
});

const KEPT_PLACE = "waits for a second free place: the last one is kept for a person's ticket";
const personAtWork = (key: string): Entry => entryOf(key, { phase: "running" });

testEach("HEY-632: a further filled run leaves a place free for a person", [
  { name: "three free", others: [], more: {}, line: null },
  { name: "one free", others: [personAtWork("P-1"), personAtWork("P-2")], more: {}, line: KEPT_PLACE },
  { name: "the pass has given one to a person's run", others: [personAtWork("P-1"), entryOf("P-2")], more: { asked: new Map([["P-2", null]]) }, line: KEPT_PLACE },
  { name: "a run the pass admitted that already shows as live is counted once", others: [personAtWork("P-1")], more: { asked: new Map([["P-1", null]]) }, line: null },
  { name: "the pass's answer for the run itself takes no second place", others: [personAtWork("P-1")], more: { asked: new Map([["F-1", null]]) }, line: null },
  { name: "a run the pass refused takes no place", others: [personAtWork("P-1"), entryOf("P-2")], more: { asked: new Map([["P-2", { wait: "w", brief: "w" }]]) }, line: null },
  { name: "a place kept for a run just planned", others: [personAtWork("P-1")], more: { kept: 1 }, line: KEPT_PLACE },
], ({ others, more, line }) => {
  const atWork = entryOf("F-2", { phase: "running" });
  assert.equal(besideFilled([atWork, ...others], { max: 4, ...more }), line);
});

test("HEY-632: the first filled run needs no second place", () => {
  assert.equal(besideFilled([personAtWork("P-1")], { max: 2 }), null);
});

test("HEY-632: a person's waiting ticket is named before the filled runs", () => {
  const atWork = running(1);
  assert.equal(besideFilled([...atWork, entryOf("P-1")], { max: 2 }), "gives way to P-1, which waits for a place to start");
  assert.equal(besideFilled([...atWork, personAtWork("P-1")], { max: 2, waiting: [ask] }), 'gives way to P-1, which waits for cores for "reading"');
});

test("HEY-523: a filled watcher that only waits for a clock holds no other filled ticket, and a person's queued ticket still does", () => {
  const watcher = entryOf("F-2", { phase: "running", working: { slotFreedAt: 1, waitingOn: "2027-01-02" } });
  assert.equal(answer([watcher]), null);
  assert.equal(answer([watcher, entryOf("P-1")]), "gives way to P-1, which waits for a place to start");
});

test("HEY-523: a filled ticket that is only queued has no place to give way for", () => {
  assert.equal(answer([entryOf("F-2")]), null);
});

test("HEY-523: the other tickets of a filled batch do not hold it", () => {
  const first = entryOf("F-1", { batch: "b" });
  const queue = queueOf([first, entryOf("F-2", { batch: "b" })]);
  const answerFor = giveWayReading(worldOf(queue, { asked: new Map([["b", null]]) }));
  assert.equal(answerFor(first), null);
});

test("HEY-523: the first in queue order is the one named", () => {
  assert.equal(answer([entryOf("P-2"), entryOf("P-1")]), "gives way to P-2, which waits for a place to start");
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
  assert.equal(besideAPersons(entryOf("F-1", { steps: [{}] })), "gives way to P-1, which waits for a place to start");
  assert.equal(answer([entryOf("P-1")], {}, []), null);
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

test("HEY-523: the first step after planning gives way", () => {
  const planned = entryOf("F-1", { ticket: { key: "F-1", priority: 1 }, planned: true });
  assert.equal(besideAPersons(planned), "gives way to P-1, which waits for a place to start");
});
