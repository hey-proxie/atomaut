import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_TICK_GAP_MS } from "../blocking-impact.ts";
import { blastTail, readBlockingRecord, shelvedBehind } from "./blast-tail.ts";
import { addressed } from "../wake/fyi-queue.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import type { BlockingRecord } from "../index.types.ts";

const NOW = Date.parse("2026-10-09T10:00:00Z");
const ROW = 4605;
const HOLDERS: Record<number, string> = { [ROW]: "worker-4605", 200: "worker-b" };

/**
 * A blocking record read at `NOW`, in which each held row shelves the rows given for it.
 * @param shelved the shelved rows, keyed by the held row they wait behind
 */
const recordOf = (shelved: Record<number, number[]>): BlockingRecord => ({ at: NOW, episodes: {}, samples: [],
  holdings: Object.fromEntries(Object.entries(shelved).map(([held, rows]) => [HOLDERS[Number(held)], { rows, heldRows: [Number(held)] }])) });
const spawned = { row: ROW, branch: "agent/x-4605", worktree: "../wt-4605", launchDir: "/tmp/wt-4605" };
const order = { session: "worker-4605", prompt: "Build the row." };

test("a holder blocking three rows is told so, with the rows", () => {
  const record = recordOf({ [ROW]: [4701, 4702, 4703] });
  assert.match(blastTail(ROW, record, NOW), /your claim blocks 3 rows \(#4701, #4702, #4703\)/);
});

test("a holder blocking one row is told too: the 5-row threshold is for the incident, not for the information", () => {
  const record = recordOf({ [ROW]: [4701] });
  assert.match(blastTail(ROW, record, NOW), /your claim blocks 1 row \(#4701\)/);
});

test("nothing shelved prints nothing: no line, no blank line", () => {
  assert.equal(blastTail(ROW, recordOf({}), NOW), "");
  assert.equal(blastTail(ROW, null, NOW), "");
});

test("rows shelved behind ANOTHER holder are not this holder's", () => {
  const record = recordOf({ 200: [4801, 4802], [ROW]: [4701] });
  assert.deepEqual(shelvedBehind(ROW, record, NOW), [4701]);
  assert.deepEqual(shelvedBehind(200, record, NOW), [4801, 4802]);
  assert.deepEqual(shelvedBehind(999, record, NOW), []);
});

test("the list is the record's list: every row shelved behind the holder, none cut", () => {
  const numbers = Array.from({ length: 28 }, (_, i) => 5000 + i);
  const record = recordOf({ [ROW]: numbers });
  assert.deepEqual(shelvedBehind(ROW, record, NOW), numbers);
  assert.match(blastTail(ROW, record, NOW), /blocks 28 rows \(#5000, #5001,.*#5027\)/);
});

test("a record older than one missed tick is not a reading of now, and one from before holdings were kept says nothing", () => {
  const record = recordOf({ [ROW]: [4701] });
  assert.equal(blastTail(ROW, record, NOW + MAX_TICK_GAP_MS), blastTail(ROW, record, NOW), "exactly the gap is still a reading");
  assert.equal(blastTail(ROW, record, NOW + MAX_TICK_GAP_MS + 1), "");
  const beforeHoldings = withoutKeys(record, "holdings");
  assert.equal(blastTail(ROW, beforeHoldings, NOW), "");
});

test("the spawned order and a later wake both carry the line, and an order with nothing shelved is byte-identical to one that was never given a reading", () => {
  const record = recordOf({ [ROW]: [4701, 4702, 4703] });
  const first = addressed(order, "worker-4605", { spawned, blocking: record, now: NOW });
  const later = addressed(order, "worker-4605", { spawned, followUp: true, blocking: record, now: NOW });
  for (const text of [first, later]) assert.match(text, /your claim blocks 3 rows \(#4701, #4702, #4703\)/);
  const bare = addressed(order, "worker-4605", { spawned });
  assert.equal(addressed(order, "worker-4605", { spawned, blocking: recordOf({}), now: NOW }), bare);
  assert.equal(first.slice(0, bare.length), bare, "the line is a tail: everything before it is the order as it was");
});

test("a standing seat's order does not carry it", () => {
  const record = recordOf({ [ROW]: [4701] });
  assert.doesNotMatch(addressed(order, "product-manager", { blocking: record, now: NOW }), /your claim blocks/);
});

const ABSENT_FILE = () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); };

test("the reader returns the record, null for an absent file quietly, and null for a corrupt one with a diagnostic", () => {
  const logged: string[] = [];
  const record = recordOf({ [ROW]: [4701] });
  assert.deepEqual(readBlockingRecord("/state", { read: () => JSON.stringify(record), log: (line) => { logged.push(line); } }), record);
  assert.equal(readBlockingRecord("/state", { read: ABSENT_FILE, log: (line) => { logged.push(line); } }), null);
  assert.equal(logged.length, 0);
  assert.equal(readBlockingRecord("/state", { read: () => "{not json", log: (line) => { logged.push(line); } }), null);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /blocking-impact\.json could not be read/);
});
