import assert from "node:assert/strict";
import { test } from "node:test";

import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { BOX_KEPT_MS, boxDetail, boxLine, boxReading, keptByOthers, withKept } from "./box-wait.ts";
import type { BoxReading } from "./box-wait.types.ts";

const row = (box: string, over: object = {}) => ({ box, out: null, trial: null, ...over });
const lease = (boxes: unknown, over: object = {}) => ({ holder: "fleet-jobs:fj-1", kind: "capture", label: "A11-1046", boxes, ...over });
const answer = (boxes: unknown, ...leases: object[]) => ({ leases, boxes });
const read = (boxes: number | string[], listing: unknown, ownKeys: string[] = []) => boxReading({ kind: "fleetFree", boxes }, listing, ownKeys);
const judged = (boxes: number | string[], listing: unknown) => read(boxes, listing) as BoxReading;
const whyOf = (listing: unknown) => {
  const reading = read(1, listing);
  return reading.status === "unreadable" ? reading.why : reading.status;
};
const statusOf = (...leases: object[]) => read(1, answer([row("a")], ...leases)).status;
const keptForOther = (reading: BoxReading) => withKept(reading, [{ box: "a", who: "A11-1050" }]) as BoxReading;

test("HEY-532: a listing that does not say which boxes are free is unreadable and never free", () => {
  const unsaid = "the fleet's lease list does not say which boxes are free";
  assert.equal(whyOf({ leases: [] }), unsaid);
  const unread = { leases: [], boxes: null, boxesUnread: "the trial record cannot be read" };
  assert.equal(whyOf(unread), "the trial record cannot be read");
  assert.equal(whyOf(answer(null)), unsaid);
  for (const listing of [undefined, { boxes: [] }]) assert.equal(whyOf(listing), "the lease list is not JSON with a list of leases");
});

test("HEY-532: a box row or a lease that cannot be trusted makes the listing unreadable", () => {
  const malformed = [null, {}, row(""), { box: "a", trial: null }, { box: "a", out: null }, row("a", { out: 1 })];
  for (const bad of malformed) {
    const listing = answer([bad]);
    assert.match(whyOf(listing), /not one row of box, out and trial/, JSON.stringify(bad));
  }
  const twice = answer([row("a"), row("a")]);
  assert.match(whyOf(twice), /not one row/);
  const unnamed = [lease(2), lease(undefined), lease([1]), lease(["a"], { label: 1 })];
  for (const bad of unnamed) {
    const listing = answer([row("a")], bad);
    assert.match(whyOf(listing), /does not name its boxes/, JSON.stringify(bad));
  }
});

test("HEY-532: a read lease holds no box, and a box that is out or leased is not free", () => {
  const counted = lease(1, { kind: "read" });
  const named = lease(["a"], { kind: "read" });
  const maintain = lease(["a"], { kind: "maintain" });
  assert.equal(statusOf(counted), "finished");
  assert.equal(statusOf(named), "finished");
  assert.equal(statusOf(maintain), "pending");
  const listing = answer([row("a", { out: "parked since 2026-12-22" })]);
  const parked = judged(1, listing);
  assert.equal(parked.status, "pending");
  assert.equal(boxDetail(parked), "0 free, 1 not working");
});

test("HEY-532: a count is given the first free boxes in number order", () => {
  const listing = answer([row("w-10"), row("w-2"), row("w-3")]);
  const reading = judged(2, listing);
  assert.deepEqual(reading.given, ["w-2", "w-3"]);
  assert.equal(boxLine("2 free boxes", reading), "2 free boxes: use w-2, w-3, kept for you for 10 minutes");
});

const NAMED = answer([row("a"), row("b", { trial: "A11-1060" }), row("c", { out: "parked" }), row("d")], lease(["d"]));
const saidOf = (...names: string[]) => boxDetail(judged(names, NAMED));

test("HEY-532: named boxes are over when every one is free, and say why each is not", () => {
  assert.equal(read(["a"], NAMED).status, "finished");
  assert.equal(saidOf("d"), "held by A11-1046");
  assert.equal(saidOf("b"), "on A11-1060's trial");
  assert.equal(saidOf("a", "c", "d"), "c parked; d held by A11-1046");
  assert.equal(read(["b"], NAMED, ["A11-1060"]).status, "finished");
});

test("HEY-532: a named box kept for another run is not free, and says for whom", () => {
  const free = judged(["a"], NAMED);
  const kept = keptForOther(free);
  assert.equal(kept.status, "pending");
  assert.equal(boxDetail(kept), "kept for A11-1050");
  assert.equal(boxLine("a to be free", kept), "a to be free is not there yet: kept for A11-1050");
});

test("HEY-532: a wait that can never end fails: a name the listing lacks, or more boxes than it has", () => {
  const listing = answer([row("a")]);
  const named = judged(["z"], listing);
  const counted = judged(2, listing);
  assert.equal(boxLine("z to be free", named), "z to be free can never happen: the fleet's listing has no box named z");
  assert.equal(boxLine("2 free boxes", counted), "2 free boxes can never happen: the fleet's listing has only 1 box");
  assert.equal(read(1, listing).status, "finished");
});

test("HEY-532: the card says how many of the free boxes are kept, and for whom", () => {
  const listing = answer([row("a"), row("b")]);
  const reading = judged(2, listing);
  const kept = keptForOther(reading);
  assert.equal(boxDetail(kept), "2 free, 1 kept for A11-1050");
});

const given = (key: string, phase: string) => ({ ticket: { key }, phase, working: { boxesGiven: { boxes: [`box-of-${key}`], at: 0 } } }) as unknown as Entry;

test("HEY-532: only other running runs' boxes are kept, for 10 minutes", () => {
  const entries = [given("A-1", "running"), given("A-2", "running"), given("A-3", "done")];
  assert.deepEqual(keptByOthers(entries, ["A-1"], BOX_KEPT_MS - 1), [{ box: "box-of-A-2", who: "A-2" }]);
  assert.deepEqual(keptByOthers(entries, ["A-1"], BOX_KEPT_MS), []);
});

const ofBatch = (key: string) => ({ ticket: { key }, phase: "running", batch: "batch-1", working: { boxesGiven: { boxes: ["a"], at: 0 } } }) as unknown as Entry;

test("HEY-532: a box given to a batch is kept once, not once for each of its tickets", () => {
  const entries = [ofBatch("A-1"), ofBatch("A-2")];
  assert.deepEqual(keptByOthers(entries, [], 1), [{ box: "a", who: "batch-1" }]);
});
