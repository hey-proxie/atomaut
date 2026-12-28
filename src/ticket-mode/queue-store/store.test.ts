import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { endBackgroundWrites } from "../../lib/state-files/kept-writes.test.support.ts";
import { startBackgroundWrites, writeKept } from "../../lib/state-files/kept-writes.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { update } from "../pool/pool-state.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { copyOf, queueOf, withFields } from "./queue-fixture.ts";
import { createQueueStore, JOIN_MS, onceSaved } from "./store.ts";
import type { CallOff, Task } from "./store.types.ts";

afterEach(endBackgroundWrites);

const START: Queue = { ...queueOf("NBF-1", "NBF-2"), ciSpend: { "NBF-1": { runs: {}, readAt: 1 } } };

/** A store over START, saved once, whose saves after that, told changes and log lines are recorded, and whose save fails while `disk.full` is set. */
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
  store.set(START);
  saves.length = 0;
  const change = (fields: Partial<Entry>): void => store.set(withFields(store.get(), "NBF-1", fields));
  return { store, change, saves, told, lines, disk, pass };
}

/** A clock a test moves: what is due by then runs, unless it was called off. */
function handClock() {
  let now = 0;
  const due = new Map<Task, number>();
  const later = (run: Task, ms: number): CallOff => {
    due.set(run, now + ms);
    return () => { due.delete(run); };
  };
  const pass = (ms: number): void => {
    now += ms;
    const ready = [...due].filter(([, at]) => at <= now).map(([run]) => run);
    for (const run of ready) due.delete(run);
    for (const run of ready) run();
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
  ["the queue's order", { ...START, entries: [...START.entries].toReversed() }],
  ["a CI warning", { ...START, ciSpend: { "NBF-1": { runs: {}, readAt: 2, warned: 300 } } }],
  ["when a CI history was first read", { ...START, ciSpend: { "NBF-1": { runs: {}, readAt: 2, historyReadAt: 2 } } }],
  ["a pull request read open", withFields(START, "NBF-1", { pullStates: { u: "open" } })],
  ["a pull request's head", withFields(START, "NBF-1", { pullHeads: {} })],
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

test("HEY-274: the first `set` is saved though it changes nothing, since the file may not say what the load filled in", () => {
  const saves: Queue[] = [];
  const store = createQueueStore(START, { save: (queue) => { saves.push(queue); }, err: assert.fail });
  store.flush();
  assert.equal(saves.length, 0, "a board that set nothing writes nothing as it exits");
  store.set(copyOf(START));
  store.set(copyOf(START));
  assert.deepEqual(saves, [START]);
});

test("HEY-274: a pool update that changes nothing still throws while a change is owed to the file, and saves no reading early", () => {
  const { store, change, saves, disk } = recorded();
  const context = { store } as unknown as PoolContext;
  change({ trackerState: "started" });
  update(context, copyOf);
  assert.equal(saves.length, 0);
  disk.full = true;
  assert.throws(() => update(context, (queue) => ({ ...queue, paused: false })), /ENOSPC/);
  assert.throws(() => update(context, copyOf), /ENOSPC/);
  disk.full = false;
  update(context, copyOf);
  assert.deepEqual(saves, [store.get()]);
});

test("HEY-274: a change is told only after it is saved, so one that cannot be told is on disk all the same", () => {
  const saves: Queue[] = [];
  const store = createQueueStore(START, { save: (queue) => { saves.push(queue); }, changed: () => { throw new Error("not told"); }, err: assert.fail });
  assert.throws(() => store.set({ ...START, paused: false }), /not told/);
  assert.deepEqual(saves, [store.get()]);
});

test("HEY-274: a write is answered once what waits is saved; it is refused when that fails, and one refused already keeps its own reason", async () => {
  const { store, change, saves, disk } = recorded();
  change({ trackerState: "started" });
  assert.equal(await onceSaved(store, Promise.resolve("answer")), "answer");
  assert.equal(saves.length, 1);
  disk.full = true;
  change({ trackerState: "completed" });
  await assert.rejects(onceSaved(store, Promise.resolve("answer")), /ENOSPC/);
  const refused = Promise.reject(new Error("no such run"));
  await assert.rejects(onceSaved(store, refused), /no such run/);
});

test("HEY-490: a write request whose state file is then not written is refused", async () => {
  const directory = temporaryDirectory("store-kept-");
  writeFileSync(join(directory, "file"), "");
  startBackgroundWrites(() => undefined);
  void writeKept(join(directory, "file", "a.json"), "one");
  await assert.rejects(onceSaved({ flush: () => undefined }, Promise.resolve("answer")), /ENOTDIR|EEXIST/);
});
