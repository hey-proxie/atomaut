// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the queue is built in memory; nothing is run and no network is reached
/** HEY-447: each condition under which a run's note is marked as holding no slot, and each way the mark goes */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import type { Entry, Queue, WorkingNote } from "./queue-entries-and-outcomes.ts";
import type { ObservedStatus } from "./queue-transitions.types.ts";
import { enqueue } from "./queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { choice, ticket } from "./queue-fixture.ts";
import { markResumed, markStarting, noteWorking, observe, slotsHeld, watchWorking } from "./queue-transitions.ts";
import { SLOT_FREED_AFTER_MS, withSlotMark } from "./slot-free-wait.ts";

const NOW = 100 * SLOT_FREED_AFTER_MS;
const LONG_IDLE = NOW - SLOT_FREED_AFTER_MS - 1;
const NOTE: WorkingNote = { reason: "waiting", at: 1, idleSince: LONG_IDLE, waiting: true, waitingOn: "the watcher" };
const RUN: Entry = { ...enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 }).entries[0]!, phase: "running", working: NOTE };

const markOf = (entry: Entry): number | undefined => withSlotMark(entry, NOW).working?.slotFreedAt;
const withNote = (note: Partial<WorkingNote>): Entry => ({ ...RUN, working: { ...NOTE, ...note } });
const queueOf = (entry: Entry): Queue => ({ ...emptyQueue(1), entries: [entry] });
const marked = withNote({ slotFreedAt: NOW - 1 });
const boardOfOne = (...entries: Entry[]): Queue => ({ ...emptyQueue(1), entries });
const markIn = (queue: Queue): number | undefined => queue.entries[0]?.working?.slotFreedAt;

test("HEY-447: a running run that waits, in words or on events, idle for more than 10 minutes, is marked, and keeps the first time", () => {
  assert.equal(markOf(RUN), NOW);
  assert.equal(markOf(withNote({ waitingOn: undefined, waits: [{ kind: "ciRun", repo: "a/b", id: 9 }] as never })), NOW);
  assert.equal(markOf(marked), NOW - 1);
  assert.equal(SLOT_FREED_AFTER_MS, 600_000);
});

testEach("HEY-447: each condition alone keeps the slot held", [
  { name: "a run that is not running", entry: { ...RUN, phase: "starting" } as Entry },
  { name: "a run at a dialog", entry: { ...RUN, waiting: true } },
  { name: "a note that declares nothing it waits on", entry: withNote({ waitingOn: undefined }) },
  { name: "a note outside its wait", entry: withNote({ waiting: undefined }) },
  { name: "a note already woken", entry: withNote({ woke: { at: 1, why: "finished" } as never }) },
  { name: "an agent idle for exactly 10 minutes", entry: withNote({ idleSince: NOW - SLOT_FREED_AFTER_MS }) },
  { name: "an agent with no idle clock", entry: withNote({ idleSince: undefined }) },
], ({ entry }) => {
  assert.equal(markOf(entry), undefined);
  assert.equal(markOf({ ...entry, working: { ...entry.working!, slotFreedAt: 1 } }), undefined, "and drops a mark it had");
});

test("HEY-447: the pass that watches an idle run marks it, so it counts to no slot, and drops the mark as it wakes it", () => {
  const unmarked = queueOf(withNote({ waiting: undefined, until: NOW + 1000 }));
  const waiting = watchWorking(unmarked, "A", { status: "idle", now: NOW, stallMs: 1000, judged: null });
  assert.equal(markIn(waiting), NOW);
  assert.equal(slotsHeld(waiting), 0);
  const woken = watchWorking(waiting, "A", { status: "idle", now: NOW + 2000, stallMs: 1000, judged: null });
  assert.equal(woken.entries[0]?.working?.woke?.why, "late");
  assert.equal(markIn(woken), undefined);
  assert.equal(slotsHeld(woken), 1);
});

const seenAs = (status: string, more: Pick<ObservedStatus, "held"> = {}): Queue => observe(queueOf(marked), "A", { ...more, status, now: NOW });
const clockIn = (queue: Queue): number | undefined => queue.entries[0]?.working?.idleSince;

testEach("HEY-447: an agent seen working or at a dialog loses the mark and its idle clock, so the 10 minutes are counted again", [
  { name: "working", queue: seenAs("working") },
  { name: "at a dialog", queue: seenAs("blocked") },
  { name: "held for a person", queue: seenAs("idle", { held: true }) },
], ({ queue }) => {
  assert.deepEqual([markIn(queue), clockIn(queue)], [undefined, undefined]);
});

test("HEY-447: the mark and the clock stay while the agent reads idle", () => {
  assert.deepEqual([markIn(seenAs("idle")), clockIn(seenAs("idle"))], [NOW - 1, LONG_IDLE]);
});

test("HEY-447: a newer note, a new start and a resumed run each begin with no mark", () => {
  const noted = noteWorking(queueOf(marked), "A", { reason: "more", at: 2, now: NOW, wait: { waitingOn: "x" } });
  const started = markStarting(queueOf({ ...marked, phase: "queued" }), "A", { now: NOW });
  const parked: Entry = { ...marked, phase: "finished", workspace: "w1", pane: "w1:p1", outcome: { kind: "needs-human", reason: "x" } };
  const resumed = markResumed(queueOf(parked), "A", NOW);
  assert.deepEqual([markIn(noted), markIn(started), markIn(resumed)], [undefined, undefined, undefined]);
});

test("HEY-447: a batch holds its one slot until all of its runs only wait", () => {
  const one = { ...marked, batch: "b" };
  const other: Entry = { ...RUN, ticket: ticket("B"), batch: "b" };
  const board = boardOfOne(one, other);
  assert.equal(slotsHeld(board), 1);
  const bothWaiting = boardOfOne(one, { ...other, working: marked.working });
  assert.equal(slotsHeld(bothWaiting), 0);
});
