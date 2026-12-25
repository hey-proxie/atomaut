// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- queues built with the board's own transitions
/** module: HEY-248 -- Remove then Queue keeps a run's merged plan steps, which the `removed` run-log event carries */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ticketOf } from "../pull-reading/kept-pulls-fixture.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue, find, remove, replace, type Queue } from "./queue-entries-and-outcomes.ts";
import { logOf } from "./run-log.ts";

const CHOICE = { model: "sonnet", effort: "high" } as const;
const MERGED = { step: 1, of: 3, prs: ["https://github.com/o/r/pull/1"] };
const OPEN = { step: 2, of: 3, prs: [], open: true as const };

/** A queued run of A11-798 with step 1 merged, step 2 recorded open, and a plan of 3 steps. */
const withSteps = (): Queue => replace(enqueue(emptyQueue(3), [ticketOf("A11-798")], { choice: CHOICE, now: 1 }), "A11-798", (entry) => ({ ...entry, steps: [MERGED, OPEN], planSteps: 3 }));

test("HEY-248: the removed event carries the merged steps, not the open one, and the plan's size", () => {
  const removed = remove(withSteps(), "A11-798", 5);
  assert.deepEqual(logOf(removed, "A11-798").at(-1), { kind: "removed", steps: [MERGED], planSteps: 3, at: 5 });
});

test("HEY-248: queueing the ticket again after the removal puts the merged steps on the new run", () => {
  const removed = remove(withSteps(), "A11-798", 5);
  const again = enqueue(removed, [ticketOf("A11-798")], { choice: CHOICE, now: 6 });
  assert.deepEqual(find(again, "A11-798")?.steps, [MERGED]);
  assert.equal(find(again, "A11-798")?.planSteps, 3);
});

test("HEY-248: a run with no merged step logs a bare removal and queues again with no steps", () => {
  const plain = enqueue(emptyQueue(3), [ticketOf("A11-798")], { choice: CHOICE, now: 1 });
  const removed = remove(plain, "A11-798", 5);
  assert.deepEqual(logOf(removed, "A11-798").at(-1), { kind: "removed", at: 5 });
  const enqueuedRemoved = enqueue(removed, [ticketOf("A11-798")], { choice: CHOICE, now: 6 });
  assert.equal(find(enqueuedRemoved, "A11-798")?.steps, undefined);
});

test("HEY-248: steps are taken only when the removal is the last thing that happened to the ticket", () => {
  const removed = remove(withSteps(), "A11-798", 5);
  const requeued = enqueue(removed, [ticketOf("A11-798")], { choice: CHOICE, now: 6 });
  const gone = remove(replace(requeued, "A11-798", ({ steps: _steps, planSteps: _size, ...entry }) => entry), "A11-798", 7);
  const enqueuedGone = enqueue(gone, [ticketOf("A11-798")], { choice: CHOICE, now: 8 });
  assert.equal(find(enqueuedGone, "A11-798")?.steps, undefined, "the newest removal had none: the older one is not read");
});

test("HEY-248: a ticket queued to be planned first takes no steps from its removed run", () => {
  const removed = remove(withSteps(), "A11-798", 5);
  const planned = enqueue(removed, [ticketOf("A11-798")], { choice: CHOICE, now: 6, planFirst: { keys: new Set(["A11-798"]), choice: CHOICE, batch: false } });
  assert.equal(find(planned, "A11-798")?.steps, undefined);
});
