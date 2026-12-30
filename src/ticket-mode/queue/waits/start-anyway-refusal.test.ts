/** module: HEY-557 -- a refused Start anyway says what holds the run, and the call that ends a ticket wait */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { enqueue, type Entry, type Queue } from "../queue-entries-and-outcomes.ts";
import { markRunning, markStarting, recordBlockers, recordPaths, resumeQueue, startAnyway, startAnywayWith } from "../queue-transitions.ts";
import { requeueBehindBlocker } from "./queue-blocker-wait.ts";
import { startAnywayRefusal } from "./start-anyway-refusal.ts";
import type { RefusalFacts, WaitOptions } from "./start-anyway-refusal.types.ts";

const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "HEY", project: null, priority: 0 }) as Ticket;
const SHARED = "app:src/a.ts";
const UNTIL = Date.UTC(2026, 11, 28, 22, 5);
const OPEN = { state: "started", status: "In Progress", pulls: {} };

/** The queued HEY-551, stopped for a wait on `keys`, with what `options` give of `until` and of the file (`path`) HEY-552 runs on. */
function waiting(keys: readonly string[], { until, path }: WaitOptions = {}): Queue {
  const live = markRunning(markStarting(board(path), "HEY-551", { now: 3 }), "HEY-551", { workspace: "w2", pane: "w2:p1" });
  return requeueBehindBlocker(live, "HEY-551", { keys, others: [], ...(until !== undefined && { until }), now: 4 });
}

/** HEY-551 queued, HEY-552 running on `path`. */
function board(path = "app:src/b.ts"): Queue {
  const enqueued = enqueue(emptyQueue(3), ["HEY-551", "HEY-552"].map(ticket), { choice: { model: "opus", effort: "high" }, now: 1 });
  const paths = new Map([["HEY-551", [SHARED]], ["HEY-552", [path]]]);
  const read = recordBlockers(recordPaths(resumeQueue(enqueued), paths), new Map([["HEY-551", []], ["HEY-552", []]]));
  return markRunning(markStarting(read, "HEY-552", { now: 2 }), "HEY-552", { workspace: "w1", pane: "w1:p1" });
}

const waiter = (queue: Queue): Entry => present(queue.entries.find(({ ticket: { key } }) => key === "HEY-551"), "the waiting entry");
const said = (queue: Queue, facts: Partial<RefusalFacts> = {}): string => startAnywayRefusal(waiter(queue), queue.entries, { isOverlapped: false, canUnlink: true, ...facts });
const unlink = (blocker: string): string => `To end the wait now: unlink(key: "${blocker}", other: "HEY-551", kind: "blocks", reason: "<why>", confirm: true)`;

test("HEY-557: a worker's wait is named with its deadline and the unlink call", () => {
  assert.equal(said(waiting(["HEY-553"], { until: UNTIL })), `HEY-551 is not held by an overlap: its worker waits on HEY-553, until it is done or 2026-12-28T22:05Z passes. ${unlink("HEY-553")}`);
});

test("HEY-557: with no deadline the time is left out", () => {
  assert.equal(said(waiting(["HEY-553"])), `HEY-551 is not held by an overlap: its worker waits on HEY-553, until it is done. ${unlink("HEY-553")}`);
});

test("HEY-557: an ordinary blocker is named as the tracker's, with the same call", () => {
  const queue = recordBlockers(board(), new Map([["HEY-551", [{ key: "HEY-553", ...OPEN }]]]));
  assert.equal(said(queue), `HEY-551 is not held by an overlap: HEY-553 blocks it in the tracker. ${unlink("HEY-553")}`);
});

test("HEY-557: several tickets are each named with their own call", () => {
  assert.equal(said(waiting(["HEY-553", "HEY-554"])), `HEY-551 is not held by an overlap: its worker waits on HEY-553, until it is done. ${unlink("HEY-553")}; its worker waits on HEY-554, until it is done. ${unlink("HEY-554")}`);
});

test("HEY-557: a tracker that cannot remove a relation is not offered unlink", () => {
  assert.equal(said(waiting(["HEY-553"]), { canUnlink: false }), "HEY-551 is not held by an overlap: its worker waits on HEY-553, until it is done. To end the wait now: remove the relation in the tracker itself, since the board cannot with this tracker");
  assert.throws(() => startAnywayWith(waiting(["HEY-553"]), "HEY-551", { now: 9, canUnlink: false }), /since the board cannot with this tracker/);
});

test("HEY-557: something else that holds it is said as the card says it, with no tool", () => {
  const queue = board();
  const held = { ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === "HEY-551" ? { ...entry, sessionWait: "Waits for a session's answer" } : entry)) };
  assert.equal(said(held), "nothing overlaps HEY-551 now; Waits for a session's answer");
});

test("HEY-557: a run nothing holds keeps the sentence it had", () => {
  assert.equal(said(board()), "nothing overlaps HEY-551 now, so there is no overlap to start past");
});

test("HEY-557: Start anyway on a waiting run throws that sentence, with an overlap beside the wait too", () => {
  assert.throws(() => startAnyway(waiting(["HEY-553"]), "HEY-551", 9), { message: said(waiting(["HEY-553"])) });
  assert.throws(() => startAnyway(waiting(["HEY-553"], { path: SHARED }), "HEY-551", 9), /HEY-551 is not held by an overlap alone: its worker waits on HEY-553, until it is done\. To end the wait now: unlink\(/);
});

test("HEY-557: an overlap beside a plan that could not be downloaded keeps its sentence", () => {
  const queue = board(SHARED);
  const held = { ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === "HEY-551" ? { ...entry, pathsFailure: "Linear answered 500" } : entry)) };
  assert.throws(() => startAnyway(held, "HEY-551", 9), { message: "HEY-551 waits on a ticket or its plan, which Start anyway does not pass" });
});
