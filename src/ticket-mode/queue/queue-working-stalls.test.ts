/**
 * What a running run waits on a person for: the first line of its dialog, and a declined safety prompt. The working note's stalls and waits are in `queue-transitions/working-note.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { emptyQueue } from "../queue-store/queue.ts";
import { declinedPrompt, toldDeclined } from "./queue-declined.ts";
import { enqueue, type Queue } from "./queue-entries-and-outcomes.ts";
import { choice, ticket } from "./queue-fixture.ts";
import { requeueForUpdate } from "./queue-pins.ts";
import { finish, markRunning, markStarting, observe } from "./queue-transitions.ts";

/** Ticket A started on a one-slot queue, running on worker w1 in pane w1:p1. */
const runningA = (): Queue => {
  const queued = enqueue(emptyQueue(1), [ticket("A")], { choice, now: 0 });
  const started = markStarting(queued, "A", { now: 1 });
  return markRunning(started, "A", { workspace: "w1", pane: "w1:p1" });
};

test("A11-174: a waiting run keeps the first line of its dialog, a run that stops waiting drops it, and a first line is ignored for a status that is not waiting", () => {
  const waiting = observe(runningA(), "A", { status: "blocked", prompt: "Which database should the migration use?" });
  assert.deepEqual([waiting.entries[0].waiting, waiting.entries[0].prompt], [true, "Which database should the migration use?"]);
  assert.equal(observe(waiting, "A", { status: "blocked" }).entries[0].prompt, undefined, "a pane with no readable dialog leaves no stale first line");
  assert.equal(observe(waiting, "A", { status: "working", prompt: "stale" }).entries[0].prompt, undefined);
});

test("A11-174: a declined safety prompt is counted, is not waiting, and is told once; the run's end and a requeue for an update drop it", () => {
  const prompt = { command: "rm -f $SC/*.done", warning: "Dangerous rm operation on possibly-empty variable path" };
  const waiting = observe(runningA(), "A", { status: "blocked", prompt: "Do you want to proceed?" });
  const declined = declinedPrompt(declinedPrompt(waiting, "A", { prompt, now: 10 }), "A", { prompt, now: 20 });
  assert.deepEqual(declined.entries[0].declined, { ...prompt, at: 20, count: 2, told: false });
  assert.deepEqual([declined.entries[0].waiting, declined.entries[0].prompt], [false, undefined]);
  assert.equal(toldDeclined(declined, "A").entries[0].declined?.told, true);
  assert.equal(finish(toldDeclined(declined, "A"), "A", { outcome: { kind: "no-outcome" }, now: 30 }).entries[0].declined, undefined);
  assert.equal(requeueForUpdate(declined, "A", { target: "v1", now: 40 }).entries[0].declined, undefined);
});
