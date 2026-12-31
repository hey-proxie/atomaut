/** HEY-324: a finding the board queued by itself never starts before a waiting ticket that has a priority set. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { fakeTicket } from "../../plugins/fakes/tracker.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { markQueuedBy, markTakenOver } from "../queue/run-log.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import { startPlaces } from "../start-order/start-place.ts";

const DAY = 24 * 60 * 60_000;
const NOW = Date.UTC(2026, 11, 23);
const CHOICE = { model: "sonnet", effort: "high" };
const LOW = 4;

/** A one-slot queue: finding F-1 of priority `finding`, queued 5 days ago by the operator (`self`) or by hand, and the low-priority P-1, queued a minute ago, `blocked` or not, with its blockers and plan read unless `unread`. */
function queueOfTwo({ self = true, finding = 0, unread = false, blocked = false } = {}): Queue {
  const older = enqueue(resumeQueue(emptyQueue(1)), [fakeTicket("F-1", { priority: finding })], { choice: CHOICE, now: NOW - 5 * DAY });
  const marked = self ? markQueuedBy(older, ["F-1"], { by: "board", reason: "operator", findings: new Set(["F-1"]) }) : older;
  const both = enqueue(marked, [fakeTicket("P-1", { priority: LOW })], { choice: CHOICE, now: NOW - 60_000 });
  const read = { paths: [] as string[], blockers: [], blockersReadAt: NOW };
  const blockers = blocked ? [{ key: "B-1", state: "started", status: "In Progress", pulls: {} }] : [];
  return { ...both, entries: both.entries.map((entry) => (entry.ticket.key === "F-1" ? { ...entry, ...read, paths: ["a:f"] } : (unread ? entry : { ...entry, ...read, paths: ["a:p"], blockers }))) };
}

const starts = (queue: Queue): string[] => nextStarts(queue, { load: 0, cores: 8, now: NOW }).map(({ ticket }) => ticket.key);

test("HEY-324: a finding the operator queued, 5 days waiting, starts after a low-priority ticket queued a minute ago", () => {
  assert.deepEqual(starts(queueOfTwo()), ["P-1"]);
  const places = startPlaces(queueOfTwo(), NOW);
  assert.equal(places.get("P-1")?.place, 1);
  assert.match(present(places.get("F-1"), "the start place of finding F-1").reason, /^a finding the board queued, after every ticket with a priority, queued /);
});

test("HEY-324: the same finding queued by the managing agent keeps today's order, and so does one somebody gave a priority", () => {
  assert.deepEqual(starts(queueOfTwo({ self: false })), ["F-1"]);
  assert.deepEqual(starts(queueOfTwo({ finding: LOW })), ["F-1"]);
});

test("HEY-324: the finding waits while the prioritised run's reads are pending, and starts when that run is blocked", () => {
  assert.deepEqual(starts(queueOfTwo({ unread: true })), []);
  assert.deepEqual(starts(queueOfTwo({ blocked: true })), ["F-1"]);
});

test("HEY-632: a finding a person has since queued keeps a person's place in the order", () => {
  const taken = markTakenOver(queueOfTwo(), "F-1");
  assert.deepEqual(starts(taken), ["F-1"]);
});
