/** no-token: none -- pure functions over queues held in memory */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { copyOf, queueOf, withFields } from "./queue-fixture.ts";
import { settleQueue } from "./settle.ts";

const HELD: Queue = { ...queueOf("NBF-1", "NBF-2"), ciBudget: 300, ciSpend: { "NBF-1": { runs: {}, readAt: 1 }, "NBF-2": { runs: {}, readAt: 1 } } };

test("HEY-274: a queue that says the same settles to the one held, whatever was built again", () => {
  assert.equal(settleQueue(HELD, copyOf(HELD)), HELD);
});

test("HEY-274: the parts that did not change keep their reference, and the one that did is the new one", () => {
  const next = { ...copyOf(withFields(HELD, "NBF-1", { trackerState: "started" })), ciSpend: { "NBF-1": { runs: {}, readAt: 2 }, "NBF-2": { runs: {}, readAt: 1 } } };
  const settled = settleQueue(HELD, next);
  assert.equal(settled.entries[0].trackerState, "started");
  assert.equal(settled.entries[1], HELD.entries[1], "the other entry is the one held");
  assert.equal(settled.runLog, HELD.runLog, "so is the run log");
  assert.equal(settled.ciSpend?.["NBF-1"].readAt, 2);
  assert.equal(settled.ciSpend?.["NBF-2"], HELD.ciSpend?.["NBF-2"], "and the other ticket's CI record");
});

test("HEY-274: an undefined field equals an absent one, on the queue and on an entry", () => {
  assert.equal(settleQueue(HELD, { ...withFields(HELD, "NBF-1", { outcome: undefined }), publish: undefined }), HELD);
  assert.equal("ciBudget" in settleQueue(HELD, { ...HELD, ciBudget: undefined }), false, "a field that is cleared is gone, as it is once saved");
});

test("HEY-274: a list in another order is a change, and so is an entry added or taken off", () => {
  const [first, second] = HELD.entries;
  assert.deepEqual(settleQueue(HELD, { ...HELD, entries: [second, first] }).entries, [second, first]);
  assert.deepEqual(settleQueue(HELD, { ...HELD, entries: [first] }).entries, [first]);
  assert.equal(settleQueue(HELD, queueOf("NBF-1", "NBF-2", "NBF-3")).entries.length, 3);
  const listed = withFields(HELD, "NBF-1", { repos: ["a", "b"] });
  assert.deepEqual(settleQueue(listed, withFields(listed, "NBF-1", { repos: ["b", "a"] })).entries[0].repos, ["b", "a"]);
});

test("HEY-274: a ticket's record that goes, or the first record of all, is a change", () => {
  assert.deepEqual(Object.keys(settleQueue(HELD, { ...HELD, ciSpend: { "NBF-1": { runs: {}, readAt: 1 } } }).ciSpend ?? {}), ["NBF-1"]);
  const none = queueOf("NBF-1");
  assert.deepEqual(settleQueue(none, { ...none, ciSpend: { "NBF-1": { runs: {}, readAt: 1 } } }).ciSpend, { "NBF-1": { runs: {}, readAt: 1 } });
});
