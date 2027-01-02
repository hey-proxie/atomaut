/**
 * HEY-675: a ticket triage filed is queued behind a person's work: marked as filled, and started after every waiting ticket that has a priority.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { isFilledTicket } from "../../filled-tickets/filled.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { afterPriority } from "../../self-queued/after-priority.ts";
import { queueOwn } from "./queue-own.ts";

const waiting = (key: string, priority: number) => ({ ticket: { key, priority, description: "" }, phase: "queued" }) as unknown as Entry;

/** A store over a queue that holds a ticket with a priority behind the one to be queued, whose queueing says `refused` when given, and what was asked of it. */
function boardOf(refused?: string) {
  let queue: Queue = { ...emptyQueue(2), entries: [waiting("A-1", 0), waiting("A-2", 3)] };
  const asked: unknown[] = [];
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const board = {
    store: store as never, stateDir: temporaryDirectory("queue-own-"), choice: () => ({ model: "opus", effort: "high" }),
    queueWritten: (async (keys: readonly string[], choice: unknown) => {
      asked.push([keys, choice]);
      if (refused !== undefined) return { refused };
      queue = { ...queue, runLog: Object.fromEntries(keys.map((key) => [key, [{ at: 0, kind: "queued" as const, model: "opus", effort: "high", planFirst: true }]])) };
      return { queued: keys };
    }) as never,
  };
  return { board, asked, queue: () => queue };
}

test("it is planned first, reads as filled, and starts after a ticket that has a priority", async () => {
  const { board, asked, queue } = boardOf();
  assert.equal(await queueOwn(board, "A-1"), null);
  assert.deepEqual(asked, [[["A-1"], { model: "opus", effort: "high", plan: true }]]);
  assert.equal(isFilledTicket(queue(), "A-1"), true);
  assert.deepEqual(afterPriority(queue().entries, queue()).map(({ ticket }) => ticket.key), ["A-2", "A-1"]);
});

test("a queue that refuses it says why, and nothing is marked", async () => {
  const { board, queue } = boardOf("the ticket is closed");
  assert.equal(await queueOwn(board, "A-1"), "the ticket is closed");
  assert.equal(isFilledTicket(queue(), "A-1"), false);
});
