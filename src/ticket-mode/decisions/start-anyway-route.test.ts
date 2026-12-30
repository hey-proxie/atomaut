/** module: HEY-297 -- a Start anyway that says why records the reason in the ticket's Decisions, then starts the run */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting, recordPaths, resumeQueue, startAnyway } from "../queue/queue-transitions.ts";
import { requeueBehindBlocker } from "../queue/waits/queue-blocker-wait.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { boardRecordsOf } from "./board-records.ts";
import { decisionWritingRoute } from "./decision-writing-route.ts";
import { startAnywayRoute } from "./start-anyway-route.ts";
import type { StartedAnywayAnswer, TrackerOverride } from "./start-anyway-route.types.ts";

const NOW = new Date(2026, 11, 22, 12).getTime();
const ticket = (key: string) => ({ key, title: key, description: "Body.\n", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "HEY", project: null, priority: 0 }) as Ticket;

/** The route over the held queue and a fake tracker; `source` replaces parts of the tracker. */
function routed(source: TrackerOverride = () => ({})) {
  const tracker = createFakeTracker(["HEY-1", "HEY-2", "HEY-3"].map(ticket));
  const queue = { now: heldQueue() };
  const started: string[] = [];
  const endHolder = (): void => { queue.now = { ...queue.now, entries: queue.now.entries.filter(({ ticket: { key } }) => key !== "HEY-1") }; };
  const dependencies = { source: { ...tracker, ...source(endHolder) }, now: () => NOW, queue: () => queue.now, start: async (key: string) => { started.push(key); queue.now = startAnyway(queue.now, key, NOW); } };
  const post = (reason: unknown, key = "HEY-2", who?: unknown) => startAnywayRoute(dependencies, key, { reason, ...(who !== undefined && { who }) });
  const held = async (key = "HEY-2") => present(await tracker.read(key), "the tracker ticket read for the key").description;
  return { post, held, started };
}

/** HEY-1 running on a file, HEY-2 queued behind it, HEY-3 queued on a file of its own. */
function heldQueue(): Queue {
  const tickets = ["HEY-1", "HEY-2", "HEY-3"].map(ticket);
  const enqueued = enqueue(emptyQueue(3), tickets, { choice: { model: "opus", effort: "high" }, now: 1 });
  const paths = new Map([["HEY-1", ["app:src/a.ts"]], ["HEY-2", ["app:src/a.ts"]], ["HEY-3", ["app:src/b.ts"]]]);
  const queued = recordPaths(resumeQueue(enqueued), paths);
  return markRunning(markStarting(queued, "HEY-1", { now: 2 }), "HEY-1", { workspace: "w1", pane: "w1:p1" });
}

test("HEY-297: the reason is recorded in the ticket's Decisions with what was passed, and the run starts", async () => {
  const { post, held, started } = routed();
  assert.deepEqual(await post("the host is idle,\nand the change is small"), [200, { startedAnyway: { heading: "## Decisions (Fake Person, 2026-12-22)", past: "HEY-1" } }]);
  assert.equal(await held(), "Body.\n\n## Decisions (Fake Person, 2026-12-22)\n\n* **Decision:** Start anyway: the host is idle, and the change is small (it overlapped HEY-1 on src/a.ts)\n");
  assert.deepEqual(started, ["HEY-2"]);
});

test("HEY-297: a refused start writes no decision", async () => {
  const { post, held, started } = routed();
  await assert.rejects(post("why not", "HEY-3"), /nothing overlaps HEY-3 now/);
  assert.deepEqual([await held("HEY-3"), started], ["Body.\n", []]);
});

test("HEY-557: the refusal of a run that waits on a ticket reaches the caller with the unlink call, and records no decision", async () => {
  const tracker = createFakeTracker([ticket("HEY-2")]);
  const live = markRunning(markStarting(heldQueue(), "HEY-2", { now: 3 }), "HEY-2", { workspace: "w2", pane: "w2:p1" });
  const waiting = requeueBehindBlocker(live, "HEY-2", { keys: ["HEY-9"], others: [], now: 4 });
  await assert.rejects(startAnywayRoute({ source: tracker, now: () => NOW, queue: () => waiting, start: async () => {} }, "HEY-2", { reason: "idle" }),
    /its worker waits on HEY-9, until it is done\. To end the wait now: unlink\(key: "HEY-9", other: "HEY-2", kind: "blocks"/);
  assert.equal(present(await tracker.read("HEY-2"), "the tracker ticket").description, "Body.\n");
});

testEach("HEY-297: a reason that says nothing writes and starts nothing", [{ name: "empty", reason: "  " }, { name: "not text", reason: 3 }, { name: "too long", reason: "x".repeat(4001) }], async ({ reason }) => {
  const { post, held, started } = routed();
  const [status] = await post(reason);
  assert.equal(status, 400);
  assert.deepEqual([await held(), started], ["Body.\n", []]);
});

test("HEY-297: a tracker that refuses the write starts nothing", async () => {
  const { post, started } = routed(() => ({ updateTicketText: async () => { throw new Error("Linear answered 500"); } }));
  const [status] = await post("idle");
  assert.deepEqual([status, started], [502, []]);
});

test("HEY-297: a run nothing holds once the reason is written starts on its own, which is no error", async () => {
  const written: string[] = [];
  const { post, started } = routed((endHolder) => ({
    updateTicketText: async (_, text) => {
      written.push(present(text.description, "the description written to the ticket"));
      endHolder();
    },
    read: async (key) => ({ ...ticket(key), description: written.at(-1) ?? "Body.\n" }),
  }));
  const [status, done] = await post("idle");
  assert.deepEqual([status, (done as StartedAnywayAnswer).startedAnyway.past, started], [200, null, []]);
});

test("HEY-297: the entry is headed with who the request names", async () => {
  const { post, held } = routed();
  await post("idle", "HEY-2", "the managing agent");
  assert.match(await held(), /## Decisions \(the managing agent, 2026-12-22\)/);
});

testEach("HEY-297: a who that is no name writes and starts nothing", [{ name: "not text", who: 3 }, { name: "two lines", who: "a\nb" }], async ({ who }) => {
  const { post, held, started } = routed();
  const [status] = await post("idle", "HEY-2", who);
  assert.equal(status, 400);
  assert.deepEqual([await held(), started], ["Body.\n", []]);
});

test("HEY-406: the recorded reason is the board's own entry", async () => {
  const recorded: [string, string][] = [];
  const tracker = createFakeTracker([ticket("HEY-2")]);
  const queue = { now: heldQueue() };
  await startAnywayRoute({ source: tracker, now: () => NOW, queue: () => queue.now, start: async () => {}, recorded: (key, text) => { recorded.push([key, text]); } }, "HEY-2", { reason: "idle" });
  assert.deepEqual(recorded, [["HEY-2", "Start anyway: idle (it overlapped HEY-1 on src/a.ts)"]]);
});

test("HEY-406: a Start anyway asked of the board goes on the run's record, and a decision asked of it does not", async () => {
  const held = { queue: heldQueue() };
  const store = { get: () => held.queue, set: (queue: Queue) => { held.queue = queue; } };
  const board = { source: createFakeTracker([ticket("HEY-2")]), now: () => NOW, store, start: async () => {}, wake: () => {}, view: () => ({}), settings: { stateDir: temporaryDirectory("start-anyway-") } };
  await decisionWritingRoute(board, { verb: "start-anyway", key: "HEY-2", body: { reason: "idle" } });
  await decisionWritingRoute(board, { verb: "decision", key: "HEY-2", body: { text: "Keep it.", recordOnly: true } });
  assert.deepEqual(boardRecordsOf(held.queue, "HEY-2"), ["Start anyway: idle (it overlapped HEY-1 on src/a.ts)"]);
});
