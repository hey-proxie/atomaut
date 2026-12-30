import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { resumeLine } from "../board-view/run-reason/worker-words.ts";
import { clockOf } from "../board-view/update-banner.ts";
import { lostText } from "../brief-text/brief-ticket-text.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue, find, type Queue, replace } from "./queue-entries-and-outcomes.ts";
import { requeueForUpdate } from "./queue-pins.ts";
import { loseInRestart, lostBeforeThisStart } from "./queue-readopt.ts";
import { finish, markRunning, markStarting, resumeQueue } from "./queue-transitions.ts";

const T0 = Date.UTC(2026, 9, 25, 15, 0, 0);
const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

/** `running` started, each in workspace `w<n>`, behind them `queued` still queued. */
function queueOf(running: readonly string[], queued: readonly string[] = []): Queue {
  const queue = resumeQueue(enqueue(emptyQueue(running.length), [...running, ...queued].map(ticket), { choice: { model: "sonnet", effort: "high" }, now: 0 }));
  let next = queue;
  for (const [index, key] of running.entries()) next = markRunning(markStarting(next, key, { now: 10 }), key, { workspace: `w${index + 1}`, pane: `w${index + 1}:p1` });
  return next;
}

test("A11-279: the runs one restart lost are queued again at the front in the order the queue held them, and a later restart's go first", () => {
  const lost = loseInRestart(loseInRestart(queueOf(["NBF-1", "NBF-2"], ["NBF-3"]), "NBF-1", 500), "NBF-2", 500);
  assert.deepEqual(lost.entries.map((each) => [each.ticket.key, each.phase]), [["NBF-1", "queued"], ["NBF-2", "queued"], ["NBF-3", "queued"]]);
  assert.equal(loseInRestart(queueOf(["NBF-1", "NBF-2"], ["NBF-3"]), "NBF-2", 600).entries[0].ticket.key, "NBF-2");
});

test("A11-279: a run stopped and queued again, or ended, drops its idle clock and resume", () => {
  const resumed = replace(queueOf(["NBF-1"]), "NBF-1", (entry) => ({ ...entry, idleSince: 1, resume: { at: 2, after: "restart" } }));
  const requeuedQueue = requeueForUpdate(resumed, "NBF-1", { target: "v0.300.0", now: 900 });
  const requeued = present(find(requeuedQueue, "NBF-1"), "the requeued queue entry of NBF-1");
  assert.deepEqual([requeued.phase, requeued.idleSince, requeued.resume], ["queued", undefined, undefined]);
  const finishedQueue = finish(resumed, "NBF-1", { outcome: { kind: "checked", reason: "done" }, now: 900 });
  const ended = present(find(finishedQueue, "NBF-1"), "the finished queue entry of NBF-1");
  assert.deepEqual([ended.phase, ended.idleSince, ended.resume], ["finished", undefined, undefined]);
});

test("A11-279: only the queueing a loss made is told of it in its brief", () => {
  const lostQueue = loseInRestart(queueOf(["NBF-1"]), "NBF-1", 500);
  const lost = present(find(lostQueue, "NBF-1"), "the restart-lost queue entry of NBF-1");
  assert.equal(lostBeforeThisStart(lost), 500);
  assert.equal(lostBeforeThisStart({ ...lost, queuedAt: 900 }), undefined, "a later queueing of the same run is not");
  assert.match(lostText(500), /^## A restart lost this run's session\n\n/);
  assert.ok(lostText(T0).includes("2026-10-25T15:00:00.000Z") && lostText(T0).includes("carry on from the earlier run's work rather than starting again"));
  assert.equal(lostText(undefined), "", "a run no restart lost has no such section");
});

test("A11-279: a running run's card says the board's resume of it, and nothing once it has none or is not running", () => {
  const running = present(find(queueOf(["NBF-1"]), "NBF-1"), "the queue entry of NBF-1");
  assert.equal(resumeLine(running), null);
  assert.equal(resumeLine({ ...running, resume: { at: T0, after: "restart" } }), `Resumed after a restart at ${clockOf(T0)}`);
  assert.equal(resumeLine({ ...running, resume: { at: T0 + 10 * 60_000, after: "idle", idleSince: T0 } }), `Idle since ${clockOf(T0)}, resumed at ${clockOf(T0 + 10 * 60_000)}`);
  assert.equal(resumeLine({ ...running, resume: { at: T0, after: "restart", refused: "agent target w1:p1 is busy" } }), "could not be prompted: agent target w1:p1 is busy");
  assert.equal(resumeLine({ ...running, phase: "finished", resume: { at: T0, after: "restart" } }), null);
});
