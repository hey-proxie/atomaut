/** no-token: none -- the store over a save the test records; nothing is spawned */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { copyOf, queueOf, withFields } from "./queue-fixture.ts";
import { createQueueStore, JOIN_MS } from "./store.ts";

const START: Queue = { ...queueOf("NBF-1", "NBF-2"), ciSpend: { "NBF-1": { runs: {}, readAt: 1 } } };

/** A store over START whose saves, told changes and log lines are recorded, and whose save fails while `disk.full` is set. */
function recorded() {
  const saves: Queue[] = [];
  const told: Queue[] = [];
  const lines: string[] = [];
  const disk = { full: false };
  const { later, pass } = handClock();
  const save = (queue: Queue): void => {
    if (disk.full) throw new Error("ENOSPC");
    saves.push(queue);
  };
  const store = createQueueStore(START, { save, changed: (queue) => { told.push(queue); }, err: (line) => { lines.push(line); }, later });
  const change = (fields: Partial<Entry>): void => store.set(withFields(store.get(), "NBF-1", fields));
  return { store, change, saves, told, lines, disk, pass };
}

/** A clock a test moves: what is due by then runs, unless it was called off. */
function handClock() {
  let now = 0;
  const due = new Map<() => void, number>();
  const later = (run: () => void, ms: number): (() => void) => {
    due.set(run, now + ms);
    return () => { due.delete(run); };
  };
  const pass = (ms: number): void => {
    now += ms;
    const ready = [...due].filter(([, at]) => at <= now).map(([run]) => run);
    ready.forEach((run) => due.delete(run));
    ready.forEach((run) => run());
  };
  return { later, pass };
}

test("HEY-274: a queue that says the same writes nothing, tells nobody, and leaves nothing to save", () => {
  const { store, saves, told, pass } = recorded();
  store.set(copyOf(START));
  store.flush();
  pass(JOIN_MS * 2);
  assert.equal(store.get(), START);
  assert.deepEqual([saves.length, told.length], [0, 0]);
});

test("HEY-274: readings within 2 seconds are told at once and saved together, once", () => {
  const { store, change, saves, told, pass } = recorded();
  change({ trackerState: "started" });
  pass(JOIN_MS / 2);
  store.set({ ...store.get(), ciBudget: 200, ciSpend: { "NBF-1": { runs: {}, readAt: 2 }, "NBF-2": { runs: {}, readAt: 2 } } });
  assert.deepEqual([saves.length, told.length], [0, 2]);
  pass(JOIN_MS / 2);
  assert.deepEqual(saves, [store.get()]);
  pass(JOIN_MS * 2);
  assert.equal(saves.length, 1, "nothing is due after it");
});

test("HEY-274: a phase change is saved when `set` returns, with the readings that waited, and the 2 seconds start again", () => {
  const { store, change, saves, pass } = recorded();
  change({ trackerState: "started" });
  pass(JOIN_MS / 2);
  change({ phase: "running" });
  assert.deepEqual(saves, [store.get()]);
  assert.deepEqual([saves[0].entries[0].trackerState, saves[0].entries[0].phase], ["started", "running"]);
  change({ trackerState: "completed" });
  pass(JOIN_MS / 2);
  assert.equal(saves.length, 1, "the first reading's timer went with the save");
  pass(JOIN_MS / 2);
  assert.equal(saves.length, 2);
});

/** Changes that a caller relies on, or that nobody has said may wait. */
const SAVED_AT_ONCE: readonly (readonly [string, Queue])[] = [
  ["a ticket queued", { ...queueOf("NBF-1", "NBF-2", "NBF-3"), ciSpend: START.ciSpend }],
  ["a ticket taken off", { ...START, entries: START.entries.slice(1) }],
  ["the queue's order", { ...START, entries: [...START.entries].reverse() }],
  ["a CI warning", { ...START, ciSpend: { "NBF-1": { runs: {}, readAt: 2, warned: 300 } } }],
  ["a log event", { ...START, runLog: { "NBF-1": [{ at: 1, kind: "merged", url: "u" }] } }],
  ["Pause", { ...START, paused: false }],
  ["a field of the queue nobody has listed", { ...START, addedLater: 1 } as Queue],
  ["a field of a run nobody has listed", withFields(START, "NBF-1", { addedLater: 1 } as Partial<Entry>)],
];

for (const [what, next] of SAVED_AT_ONCE) {
  test(`HEY-274: ${what} is saved when \`set\` returns`, () => {
    const { store, saves } = recorded();
    store.set(next);
    assert.deepEqual(saves, [store.get()]);
  });
}

test("HEY-274: flush saves what waits, once", () => {
  const { store, change, saves, pass } = recorded();
  change({ trackerState: "started" });
  store.flush();
  store.flush();
  pass(JOIN_MS);
  assert.equal(saves.length, 1);
});

test("HEY-274: a joined save that fails is said, and tried again 2 seconds later", () => {
  const { store, change, saves, lines, disk, pass } = recorded();
  disk.full = true;
  change({ trackerState: "started" });
  pass(JOIN_MS);
  assert.deepEqual(lines, ["the queue could not be saved, and is tried again in 2 s: ENOSPC"]);
  disk.full = false;
  pass(JOIN_MS);
  assert.deepEqual(saves, [store.get()]);
});

test("HEY-274: a save that a caller relies on throws to it when it fails, and asking for the same again is not taken as saved", () => {
  const { store, saves, disk } = recorded();
  disk.full = true;
  const unpaused = { ...START, paused: false };
  assert.throws(() => store.set(unpaused), /ENOSPC/);
  assert.throws(() => store.set(copyOf(unpaused)), /ENOSPC/, "the change is held in memory but owed to the file");
  assert.throws(() => store.flush(), /ENOSPC/);
  disk.full = false;
  store.set(copyOf(unpaused));
  assert.deepEqual(saves, [store.get()]);
});
