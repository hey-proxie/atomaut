/**
 * HEY-691: three requests whose retries had filed their tickets still showed as Failed, days later.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { askedAgain, retryWriter } from "../outside-calls/failed-retry.ts";
import { dismissFinishedWriters, dismissWriter, emptyQueue, STOPPED_ON_THE_BOARD } from "../queue-store/queue.ts";
import { queueView } from "../queue-view/queue-view.ts";
import { writersViewOf } from "../read-routes.ts";
import type { MendableRun } from "./mended-request.types.ts";
import type { Queue } from "./queue-entries-and-outcomes.ts";

const NOW = 1_000_000;
const FAILURE = "team A11 has no label named Goal › Ticket mode";
const TICKET = { key: "A11-917", url: null, inPick: true } as const;
const FAILED: MendableRun = { id: "w1", request: "Add a retry button", mode: "quick", placement: "auto", form: {}, phase: "finished", queuedAt: NOW, finishedAt: NOW, tickets: [], failure: FAILURE };
const FILED: Partial<MendableRun> = { tickets: [TICKET], afterWriting: { queued: 1 } };

const queueOf = (...writers: MendableRun[]): Queue => ({ ...emptyQueue(3), writers });
const FIRST = queueOf(FAILED);
/** `queue` with its request `id` ended as `over` says. */
const ended = (queue: Queue, id: string, over: Partial<MendableRun>): Queue =>
  ({ ...queue, writers: present(queue.writers, "the queue's requests").map((run) => (run.id === id ? { ...run, phase: "finished" as const, ...over } : run)) });
const retried = (over: Partial<MendableRun>): Queue => ended(retryWriter(FIRST, "w1", NOW).queue, "w1-retry", over);
const askedTwice = (over: Partial<MendableRun>): Queue =>
  ended(askedAgain(retried({ failure: "again" }), "w1-retry", { agent: "mcp", as: "w3", now: NOW }), "w3", over);

/** What the page is told of the request `id` on `queue`. */
const shown = (queue: Queue, id = "w1") => present(writersViewOf(queue).runs.find((run) => run.id === id), `the request ${id}`);
const outcomeOf = (queue: Queue) => {
  const run = shown(queue);
  return [run.status, run.tickets.map(({ key }) => key), run.afterWriting, run.mendedBy ?? null];
};
const DONE_BY = (by: string) => ["done", ["A11-917"], { queued: 1 }, by];
const STILL_FAILED = ["failed", [], undefined, null];

testEach("HEY-691: a failed request shows as done, with the ticket, once its retry has filed", [
  { name: "the board's own retry", queue: retried(FILED), by: "w1-retry" },
  { name: "a retry asked with write_tickets(retry_of)", queue: ended(askedAgain(FIRST, "w1", { agent: "mcp", as: "w2", now: NOW }), "w2", FILED), by: "w2" },
  { name: "a retry of a retry", queue: askedTwice(FILED), by: "w3" },
], ({ queue, by }) => {
  assert.deepEqual(outcomeOf(queue), DONE_BY(by));
  assert.equal(shown(queue).failure, FAILURE, "the failure stays as the record");
});

testEach("HEY-691: the first request stays failed while its retry has not filed", [
  { name: "is still queued", queue: retryWriter(FIRST, "w1", NOW).queue },
  { name: "is still running, with a ticket filed", queue: retried({ ...FILED, phase: "running" }) },
  { name: "failed", queue: retried({ failure: "again" }) },
  { name: "failed after it filed a ticket", queue: retried({ ...FILED, failure: "again" }) },
  { name: "was stopped by a person", queue: retried({ failure: STOPPED_ON_THE_BOARD }) },
  { name: "ended with nothing filed and nothing said", queue: retried({}) },
], ({ queue }) => {
  assert.deepEqual(outcomeOf(queue), STILL_FAILED);
});

test("HEY-691: a retry that found nothing to file mends the first request", () => {
  const nothingToFile = { reason: "fixed already", tickets: ["HEY-579"] };
  const run = shown(retried({ nothingToFile }));
  assert.deepEqual([run.status, run.nothingToFile], ["done", nothingToFile]);
});

test("HEY-691: a request that did not fail is not mended by a run that names it", () => {
  const queue = queueOf({ ...FAILED, failure: undefined }, { ...FAILED, id: "w2", failure: undefined, tickets: [TICKET], retryOf: { id: "w1", failure: FAILURE } });
  assert.deepEqual(outcomeOf(queue), ["done", [], undefined, null]);
});

testEach("HEY-691: the first request stays done once its retry leaves the board", [
  { name: "dismissed", clear: (queue: Queue) => dismissWriter(queue, "w1-retry") },
  { name: "cleared by a Clear all that names it alone", clear: (queue: Queue) => dismissFinishedWriters(queue, ["w1-retry"]) },
], ({ clear }) => {
  const cleared = clear(retried(FILED));
  assert.deepEqual(writersViewOf(cleared).runs.map(({ id }) => id), ["w1"]);
  assert.deepEqual(outcomeOf(cleared), DONE_BY("w1-retry"));
  assert.equal("mended" in shown(cleared), false, "the record is not served beside what it says");
});

test("HEY-691: a Clear all of every request leaves none, and one that keeps the first keeps it done", () => {
  assert.deepEqual(dismissFinishedWriters(retried(FILED)).writers, []);
  const both = askedTwice(FILED);
  assert.deepEqual(outcomeOf(dismissFinishedWriters(both, ["w1-retry", "w3"])), DONE_BY("w3"));
});

testEach("HEY-691: a retry in the middle that is dismissed does not cut the first request off", [
  { name: "before the last retry ends", change: (queue: Queue) => ended(dismissWriter(queue, "w1-retry"), "w3", FILED) },
  { name: "after it ends", change: (queue: Queue) => dismissWriter(ended(queue, "w3", FILED), "w1-retry") },
], ({ change }) => {
  const queue = change(askedTwice({ phase: "queued" }));
  assert.deepEqual(outcomeOf(queue), DONE_BY("w3"));
  assert.deepEqual(outcomeOf(dismissWriter(queue, "w3")), DONE_BY("w3"));
  assert.equal("retriedBefore" in shown(queue, "w3"), false);
});

test("HEY-691: dismissing a failed retry leaves the first request failed, with nothing recorded", () => {
  const cleared = dismissWriter(retried({ failure: "again" }), "w1-retry");
  assert.deepEqual(cleared.writers, [{ ...FAILED, retried: true }]);
});

test("HEY-691: the queue read, which board_status reads, names the retry and its ticket, before and after it leaves the board", () => {
  for (const queue of [retried(FILED), dismissWriter(retried(FILED), "w1-retry")]) assertNamesRetry(queue);
});

/** The board's queue read of `queue`. */
const readOf = (queue: Queue) =>
  queueView({ store: { get: () => queue }, pool: {}, update: () => ({ version: null, note: null, next: null }), settings: { ciBudgetMinutes: 0, stateDir: temporaryDirectory("mended-view-") } } as unknown as Parameters<typeof queueView>[0]);

/** Asserts that the first request of `queue`, as the queue read sends it, names its retry and the ticket, without the record kept on it. */
function assertNamesRetry(queue: Queue) {
  const [first] = readOf(queue).writers;
  assert.deepEqual([first.tickets, first.mendedBy, "mended" in first], [[TICKET], "w1-retry", false]);
}

test("HEY-691: a retry that leaves records its id and what it ended with, and nothing it did not", () => {
  const cleared = dismissWriter(retried({ tickets: [TICKET] }), "w1-retry");
  assert.deepEqual(cleared.writers, [{ ...FAILED, retried: true, mended: { by: "w1-retry", tickets: [TICKET] } }]);
});

test("HEY-691: dismissing another request writes nothing on a mended one whose retry is still there", () => {
  const queue = retried(FILED);
  const other: MendableRun = { ...FAILED, id: "other" };
  const cleared = dismissWriter({ ...queue, writers: [...present(queue.writers, "the queue's requests"), other] }, "other");
  assert.deepEqual(cleared.writers, queue.writers);
});
