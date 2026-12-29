/**
 * HEY-572: which boxes are kept from a filled run, and for whom
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Reading } from "../wait-on/index.types.ts";
import type { Judged } from "../wait-on/wait-verdict.types.ts";
import { boxAsksOf, judgedForFilled, keptForPeople, withFleetKept } from "./box-ask.ts";

const entryOf = (key: string, working: Record<string, unknown> | undefined, more: Record<string, unknown> = {}): Entry => ({ ticket: { key }, phase: "running", working, ...more }) as unknown as Entry;
const job = { kind: "fleetJob", id: "fj-1" };
const asksOf = (entries: readonly Entry[], { over = false } = {}) => boxAsksOf(entries, (entry) => entry.ticket.key.startsWith("F-"), () => over);

testEach("HEY-572: what a person's waiting run keeps", [
  { name: "a fleet job keeps any box", waits: [job], boxes: null },
  { name: "a number keeps any box", waits: [{ kind: "fleetFree", boxes: 1 }], boxes: null },
  { name: "the whole fleet keeps any box", waits: [{ kind: "fleetFree" }], boxes: null },
  { name: "named boxes keep those", waits: [{ kind: "fleetFree", boxes: ["w7"] }], boxes: ["w7"] },
], ({ waits, boxes }) => {
  assert.deepEqual(asksOf([entryOf("P-1", { waits })]), [{ who: "P-1", boxes }]);
});

testEach("HEY-572: what keeps nothing", [
  { name: "a filled run's wait", entry: entryOf("F-2", { waits: [job] }) },
  { name: "a run that was woken", entry: entryOf("P-1", { waits: [job], woke: { at: 1 } }) },
  { name: "a run whose wake herdr refused as often as the board tries", entry: entryOf("P-1", { waits: [job], wakeTries: 3 }) },
  { name: "a repeat of an ended wait, once stalled", entry: entryOf("P-1", { waits: [job], repeat: true, stalled: true, woke: { at: 1 } }) },
  { name: "a job that ended", entry: entryOf("P-1", { waits: [job], ended: [job] }) },
  { name: "a finished run", entry: entryOf("P-1", { waits: [job] }, { phase: "finished" }) },
  { name: "another wait", entry: entryOf("P-1", { waits: [{ kind: "fleetLease", name: "x" }] }) },
  { name: "a run with no note", entry: entryOf("P-1", undefined) },
], ({ entry }) => {
  assert.deepEqual(asksOf([entry]), []);
});

test("HEY-572: a wait declared again is asking before its first reading, though it carries the earlier wake", () => {
  assert.equal(asksOf([entryOf("P-1", { waits: [job], repeat: true, woke: { at: 1 } })]).length, 1);
});

test("HEY-572: a fleet job read as ended asks no more, and a box wait still does", () => {
  const entry = entryOf("P-1", { waits: [job, { kind: "fleetFree", boxes: ["w7"] }] });
  assert.deepEqual(asksOf([entry], { over: true }), [{ who: "P-1", boxes: ["w7"] }]);
});

test("HEY-572: a batch is named by its batch", () => {
  assert.equal(asksOf([entryOf("P-1", { waits: [job] }, { batch: "b" })])[0].who, "b");
});

const judgedOf = (...readings: Reading[]): Judged => ({ readings, readAt: 1, text: "t", verdict: { over: false } as never });
const rows = ["w1", "w2"].map((box) => ({ box, heldBy: null, out: null, trial: null }));
const boxReading = { wait: { kind: "fleetFree", boxes: 1 }, status: "finished", rows, kept: [], given: ["w1"] } as Reading;

test("HEY-572: any box is every box the reading lists, and a named one is itself", () => {
  const kept = keptForPeople([{ who: "P-1", boxes: ["w2"] }, { who: "P-2", boxes: null }], judgedOf(boxReading));
  assert.deepEqual(kept, [{ box: "w2", who: "P-1" }, { box: "w1", who: "P-2" }, { box: "w2", who: "P-2" }]);
});

test("HEY-572: a filled run's wait for the whole free fleet stays pending while a person's run asks for a box", () => {
  const free = { wait: { kind: "fleetFree" }, status: "finished", held: [] } as Reading;
  const held = withFleetKept([{ who: "P-1", boxes: null }, { who: "P-1", boxes: ["w1"] }], judgedOf(free), 1);
  assert.equal(held.readings[0].status, "pending");
  assert.equal(held.text, "Waiting on the fleet to be free (kept for P-1)");
});

testEach("HEY-572: a reading with nothing to hold is left as it is", [
  { name: "no person asks", asks: [], reading: { wait: { kind: "fleetFree" }, status: "finished", held: [] } as Reading },
  { name: "a lease wait takes no box", asks: [{ who: "P-1", boxes: null }], reading: { wait: { kind: "fleetLease", name: "x" }, status: "finished", held: [] } as Reading },
], ({ asks, reading }) => {
  const judged = judgedOf(reading);
  assert.equal(withFleetKept(asks, judged, 1), judged);
});

test("HEY-572: a box given to another run is said to be kept for it, though a person's run asks for it too", () => {
  const taken = { ...boxReading, wait: { kind: "fleetFree", boxes: 2 } } as Reading;
  const judged = judgedForFilled(judgedOf(taken), { given: [{ box: "w1", who: "F-9" }], asks: [{ who: "P-1", boxes: null }], at: 1 });
  assert.equal(judged?.text, "Waiting on 2 free boxes (2 free, kept for F-9, P-1)");
});
