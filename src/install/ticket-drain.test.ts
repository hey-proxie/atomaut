// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the queue and the listing are given; nothing is spawned
import assert from "node:assert/strict";
import { test } from "node:test";

import { emptyQueue } from "../ticket-mode/queue-store/queue.ts";
import type { Queue } from "../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { ticketHolds } from "./ticket-drain.ts";

const run = (key: string, phase: string, batch?: string) => ({ ticket: { key }, phase, batch });
const queue = {
  ...emptyQueue(9),
  entries: [run("HEY-1", "starting"), run("HEY-2", "running"), run("HEY-3", "running", "b1"), run("HEY-4", "running", "b1"), run("HEY-5", "queued"), run("HEY-6", "finished")],
  publish: { id: "p1", phase: "running" },
  writers: [{ id: "w1", phase: "starting" }, { id: "w2", phase: "queued" }, { id: "w3", phase: "finished" }],
} as unknown as Queue;

test("starting and running runs, a batch once, the publish run and a writer run are each named; queued and finished ones are not", () => {
  assert.deepEqual(ticketHolds({ queue: () => queue, agents: () => [] }), [
    "live run HEY-1 (starting)", "live run HEY-2 (running)", "live run HEY-3+HEY-4 (running)", "live run publish p1 (running)", "live run writer w1 (starting)",
  ]);
});

const agentsWithMe = () => [{ label: "a", status: "working" }, { label: "b", status: "idle" }, { label: "me", status: "working" }];

test("only a working agent holds, and an ignored one does not", () => {
  const agents = agentsWithMe;
  assert.deepEqual(ticketHolds({ queue: () => emptyQueue(1), agents }, ["me"]), ["ticket agent a is mid-turn"]);
});

test("each failed read is NOT READ", () => {
  assert.deepEqual(ticketHolds({ queue: () => null, agents: () => null }), ["NOT READ: the board's queue", "NOT READ: herdr's listing of the tickets session"]);
});
