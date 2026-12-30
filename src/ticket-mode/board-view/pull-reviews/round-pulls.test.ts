import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { finishedWith, ticketOf } from "../../pull-reading/kept-pulls-fixture.ts";
import { enqueue, find, type Queue, replace } from "../../queue/queue-entries-and-outcomes.ts";
import { reviewRound } from "../../queue/queue-entries-and-outcomes/resumed-rounds.ts";
import { resumeQueue } from "../../queue/queue-transitions.ts";
import { nextStarts } from "../../queue-store/queue/starts.ts";
import { runStatus, waitsOn } from "../pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "../pull-status-and-notes/waits-text.ts";

const PULL = "https://github.com/a11ign/announcement-emulator/pull/20";
const BLOCKER = { key: "A11-229", state: "started", status: "In Progress", pulls: {} };

/** A11-234 finished on #20 and queued again as a review round, its ticket blocked by A11-229 (which is queued itself, so it cannot be stacked on); `more` is set on the round. */
function roundBehindBlocker(more: Record<string, unknown> = {}): Queue {
  const finished = finishedWith("A11-234", { kind: "ready-pr", prs: [{ repo: "announcement-emulator", url: PULL }] }, { at: 10 });
  const round = replace(finished, "A11-234", (entry) => ({ ...reviewRound(entry, [{ repo: "announcement-emulator", url: PULL }], 20), blockers: [BLOCKER], ...more }));
  return resumeQueue(enqueue(round, [ticketOf("A11-229")], { choice: { model: "sonnet", effort: "high" }, now: 30 }));
}

test("A11-298: a review round on an open pull request waits on none of its ticket's blockers, and starts", () => {
  const queue = roundBehindBlocker();
  const round = present(find(queue, "A11-234"), "the queue entry of A11-234");
  assert.deepEqual(waitsOn(round, queue.entries), []);
  assert.equal(runStatus(round, queue.entries), "queued");
  assert.equal(waitNote(round, queue.entries), null);
  assert.ok(nextStarts(queue, { load: 0, cores: 14 }).some((entry) => entry.ticket.key === "A11-234"), "the pass starts it");
});

test("A11-298: the same ticket queued as a first run still waits on its blocker", () => {
  const queue = roundBehindBlocker();
  const first = { ...present(find(queue, "A11-234"), "the queue entry of A11-234"), review: undefined };
  const entries = queue.entries.map((entry) => (entry.ticket.key === "A11-234" ? first : entry));
  assert.deepEqual(waitsOn(first, entries).map(({ key }) => key), ["A11-229"]);
  assert.equal(runStatus(first, entries), "blocked");
});

test("A11-298: a round whose pull requests are all merged is no round on an open pull request, so it keeps waiting on its blockers until the watch drops it", () => {
  const queue = roundBehindBlocker({ pullStates: { [PULL]: "merged" } });
  const queueEntry = present(find(queue, "A11-234"), "the queue entry of A11-234");
  assert.deepEqual(waitsOn(queueEntry, queue.entries).map(({ key }) => key), ["A11-229"]);
});

test("A11-298: a round queued behind a ticket its worker waited on stays behind it: the worker asked for that ticket to be done", () => {
  const queue = roundBehindBlocker({ blockers: [], stoppedForBlocker: { at: 25, keys: ["A11-229"] } });
  const blockedRound = present(find(queue, "A11-234"), "the queue entry of A11-234");
  assert.deepEqual(waitsOn(blockedRound, queue.entries).map(({ key }) => key), ["A11-229"]);
  assert.equal(nextStarts(queue, { load: 0, cores: 14 }).some((entry) => entry.ticket.key === "A11-234"), false);
});

test("A11-298: a talk session on a pull request is a person's and keeps its blockers' hold", () => {
  const queue = roundBehindBlocker({ talk: true });
  const talkRound = present(find(queue, "A11-234"), "the queue entry of A11-234");
  assert.deepEqual(waitsOn(talkRound, queue.entries).map(({ key }) => key), ["A11-229"]);
});

test("A11-298: a round and the ticket that blocks its ticket are not run together on files they share: the blocker is held behind the round's pull request", () => {
  const queue = roundBehindBlocker();
  const blocker = replace(queue, "A11-229", (entry) => ({ ...entry, paths: ["announcement-emulator:middleware/package.json"] }));
  const round = replace(blocker, "A11-234", (entry) => ({ ...entry, pullFiles: { [PULL]: ["middleware/package.json"] } }));
  assert.deepEqual(nextStarts(round, { load: 0, cores: 14 }).map((entry) => entry.ticket.key), ["A11-234"], "one of the two starts in a pass, not both");
});
