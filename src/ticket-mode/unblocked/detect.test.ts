// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure decisions over tickets and times
/**
 * HEY-171: which tickets the board queues once their last blocker is done, and when it lists one as unblocked-idle: a ticket seen blocked and then unblocked is queued; one never seen blocked is listed, after more than 15 minutes, and not
 * before; a ticket that is queued or blocked again leaves the list.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Blocker, Ticket } from "../ticket-source/source.ts";
import { idleTooLong, isAllDone, isFollowed, NONE_SEEN, observe, queued, UNBLOCKED_IDLE_MS } from "./detect.ts";
import type { Listed } from "./detect.types.ts";

const LABEL = "Ticket mode";
const ticket = (key: string, over: Partial<Ticket> = {}): Ticket => ({ key, title: key, description: "", url: "", branch: key, status: "Backlog", statusType: "backlog", statusOrder: 0, team: "T", project: null, priority: 0, parent: null, labels: [{ name: LABEL, group: null }], ...over }) as Ticket;
const blocker = (key: string, state: string): Blocker => ({ key, state, status: state, pulls: {} });
const listed = (key: string, blockers: Blocker[], over: Partial<Ticket> = {}): Listed => ({ ticket: ticket(key, over), blockers });
const look = (seen: typeof NONE_SEEN, tickets: Listed[], now: number) => observe(seen, { listed: tickets, onBoard: new Set(), label: LABEL }, now);

test("HEY-171: a ticket with an open blocker is seen blocked from the time it was first seen so, and is queued by nothing", () => {
  const first = look(NONE_SEEN, [listed("A-9", [blocker("A-1", "started")])], 100);
  assert.deepEqual([first.seen.blocked, first.toQueue], [{ "A-9": 100 }, []]);
  const later = look(first.seen, [listed("A-9", [blocker("A-1", "started")])], 900);
  assert.deepEqual(later.seen.blocked, { "A-9": 100 });
});

test("HEY-171: a ticket seen blocked whose blockers are all completed is queued, and is idle from that time", () => {
  const blocked = look(NONE_SEEN, [listed("A-9", [blocker("A-1", "started"), blocker("A-2", "unstarted")])], 100).seen;
  const half = look(blocked, [listed("A-9", [blocker("A-1", "completed"), blocker("A-2", "unstarted")])], 200);
  assert.deepEqual([half.toQueue, half.seen.blocked], [[], { "A-9": 100 }], "one blocker is still open");
  const done = look(half.seen, [listed("A-9", [blocker("A-1", "completed"), blocker("A-2", "completed")])], 300);
  assert.deepEqual([done.toQueue, done.seen.idle, done.seen.blocked], [["A-9"], { "A-9": 300 }, { "A-9": 100 }], "it stays seen blocked until it is queued, so a refused add is tried again");
});

test("HEY-171: a ticket never seen blocked is not queued, and is idle from the time it was first seen with every blocker done", () => {
  const first = look(NONE_SEEN, [listed("A-9", [blocker("A-1", "completed")])], 100);
  assert.deepEqual([first.toQueue, first.seen.idle], [[], { "A-9": 100 }]);
  const later = look(first.seen, [listed("A-9", [blocker("A-1", "completed")])], 500);
  assert.deepEqual(later.seen.idle, { "A-9": 100 });
});

test("HEY-171: blockers that were all canceled are listed but never queued by the board, since no merge freed the ticket", () => {
  const blocked = look(NONE_SEEN, [listed("A-9", [blocker("A-1", "started")])], 100).seen;
  const canceled = look(blocked, [listed("A-9", [blocker("A-1", "canceled")])], 200);
  assert.deepEqual([canceled.toQueue, canceled.seen.idle], [[], { "A-9": 200 }]);
});

test("HEY-171: a ticket with no blocker, one that is on the board, one that has started, a parent with open sub-issues and one without the label are not followed", () => {
  const seen = look(NONE_SEEN, [
    listed("A-1", []), listed("A-2", [blocker("B-1", "started")]), listed("A-3", [blocker("B-1", "started")], { statusType: "started" }),
    listed("A-4", [blocker("B-1", "started")], { children: ["A-5"] }), listed("A-6", [blocker("B-1", "started")], { labels: [] }), listed("A-7", [blocker("B-1", "started")]),
  ], 100).seen;
  assert.deepEqual(Object.keys(seen.blocked), ["A-2", "A-7"]);
  const onBoard = observe(NONE_SEEN, { listed: [listed("A-2", [blocker("B-1", "started")])], onBoard: new Set(["A-2"]), label: LABEL }, 100).seen;
  assert.deepEqual(onBoard, NONE_SEEN, "on the board");
  assert.equal(isFollowed(ticket("A-8", { statusType: "unstarted" }), LABEL), true, "Todo is followed");
  assert.equal(isFollowed(ticket("A-8", { labels: [{ name: "ticket MODE", group: null }] }), LABEL), true, "the label is matched without case");
});

test("HEY-171: a blocker that is reopened takes the ticket out of idle, and a ticket that is queued is no longer seen", () => {
  const idle = look(NONE_SEEN, [listed("A-9", [blocker("A-1", "completed")])], 100).seen;
  const reopened = look(idle, [listed("A-9", [blocker("A-1", "started")])], 200);
  assert.deepEqual(reopened.seen, { blocked: { "A-9": 200 }, idle: {} });
  assert.deepEqual(queued({ blocked: { "A-9": 1 }, idle: { "A-9": 2, "A-8": 3 } }, "A-9"), { blocked: {}, idle: { "A-8": 3 } });
  const onBoard = observe(idle, { listed: [listed("A-9", [blocker("A-1", "completed")])], onBoard: new Set(["A-9"]), label: LABEL }, 200).seen;
  assert.deepEqual(onBoard, NONE_SEEN, "on the board");
});

test("HEY-171: allDone needs a blocker, and every one done", () => {
  assert.deepEqual([isAllDone([]), isAllDone([blocker("A", "completed")]), isAllDone([blocker("A", "completed"), blocker("B", "started")]), isAllDone([blocker("A", "duplicate")])], [false, true, false, true]);
});

test("HEY-171: a ticket is listed at 15 minutes plus 1 ms and not at 15 minutes, oldest first", () => {
  const seen = { blocked: {}, idle: { "A-2": 1_000, "A-1": 500 } };
  assert.deepEqual(idleTooLong(seen, 500 + UNBLOCKED_IDLE_MS), [], "exactly 15 minutes");
  assert.deepEqual(idleTooLong(seen, 500 + UNBLOCKED_IDLE_MS + 1), [{ key: "A-1", since: 500 }]);
  assert.deepEqual(idleTooLong(seen, 1_000 + UNBLOCKED_IDLE_MS + 1).map(({ key }) => key), ["A-1", "A-2"]);
  assert.equal(UNBLOCKED_IDLE_MS, 15 * 60_000);
});
