/**
 * Tests of the Pick view's list and its assignee default, the queue's de-duplication, and queueing a parent's children.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { QueueView } from "../queue-view/queue-view.ts";
import type { TicketView } from "../read-routes.types.ts";
import type { ConfigView } from "../read-routes/page-reads.ts";
import { board, epicBoard, keyed, overHttp, ticket } from "./board-fixture.ts";
import type { PickConfig, PickEmpty } from "./pick-and-children.types.ts";
import type { QueueChildrenView } from "./queue-requests.types.ts";

test("A11-69: the board says which tickets the Pick view lists, and why it is empty, naming the key's person only when it lists theirs", async () => {
  const [, config] = await board().api("GET", "/api/config", { body: {} }) as [number, PickConfig];
  assert.equal(config.pick, "assigned to you");
  let asked = 0;
  const named = board({ port: 4747, ticketSettings: {}, extra: { source: { assigned: async () => [], read: async () => null, download: async () => [], viewer: async () => { asked += 1; return "Dan Beck"; } } } });
  const [status, pick] = await named.api("GET", "/api/pick", { body: {} }) as [number, PickEmpty];
  assert.equal(status, 200);
  assert.match(pick.empty, /^No open tickets are assigned to Dan Beck,.*tickets\.pick/);
  const failing = board({ port: 4747, ticketSettings: {}, extra: { source: { assigned: async () => [], read: async () => null, download: async () => [], viewer: async () => { throw new Error("Linear answered 500"); } } } });
  assert.match((await failing.api("GET", "/api/pick", { body: {} }) as [number, PickEmpty])[1].empty, /^No open tickets are assigned to you,/, "a tracker that cannot say whose key it is reads as you");
  const team = board({ port: 4747, ticketSettings: { pick: { team: "A11" } }, extra: { source: { assigned: async () => [], read: async () => null, download: async () => [], viewer: async () => { asked += 1; return "x"; } } } });
  const [, teamConfig] = await team.api("GET", "/api/config", { body: {} }) as [number, PickConfig];
  assert.equal(teamConfig.pick, "open in team A11");
  assert.match((await team.api("GET", "/api/pick", { body: {} }) as [number, PickEmpty])[1].empty, /^Team A11 has no open tickets/);
  assert.equal(asked, 1, "a team's list names no person, so none is asked for");
});

test("A11-108: the config names the Assignee filter's default and the key's person, read once and kept; a failed read is null and is asked again", async () => {
  let asked = 0;
  let isDown = true;
  const tracker: TicketSource = {
    assigned: async () => [{ ...ticket("NBF-1"), assignee: { id: "dan", name: "Dan Beck" } }, ticket("NBF-2")], read: async () => null, download: async () => [],
    me: async () => { asked += 1; if (isDown) throw new Error("Linear answered 500"); return { id: "dan", name: "Dan Beck" }; },
  };
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  const [, failed] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(failed.viewer, null, "a tracker that cannot say whose key it is gives null, and the page lists every ticket");
  assert.deepEqual([failed.pickDefault, failed.pickOpen], ["you", "open"]);
  isDown = false;
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual(config.viewer, { id: "dan", name: "Dan Beck" });
  await served.api("GET", "/api/config", { body: {} });
  assert.equal(asked, 2, "the failed read is asked again, and the one that worked is kept");
  const [, list] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.deepEqual(list.map((t) => t.assignee), [{ id: "dan", name: "Dan Beck" }, undefined], "each ticket carries its assignee, unassigned with none");
});

test("A11-108: a team or a project names Anyone as the default and its own words for it, and reads no person", async () => {
  const [, config] = await board({ port: 4747, ticketSettings: { pick: { team: "A11" } } }).api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual([config.pickDefault, config.pickOpen], ["anyone", "open in team A11"]);
  const [, mine] = await board().api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual([mine.pickDefault, mine.pickOpen], ["you", "open"]);
});

test("HEY-274: one ticket sent to /api/queue under two keys the tracker knows it by is queued once", async () => {
  const source: TicketSource = { assigned: async () => [ticket("A11-50")], read: async () => ticket("A11-50"), download: async () => [] };
  const [status, queue] = await board({ port: 4747, ticketSettings: {}, extra: { source } }).api("POST", "/api/queue", { body: { keys: ["A11-50", "OLD-7"], model: "opus", effort: "high" } }) as [number, QueueView];
  assert.deepEqual([status, queue.entries.map((entry) => entry.ticket.key)], [200, ["A11-50"]]);
});

test("A11-429: a parent sent to /api/queue is queued as its open sub-issues, never itself, beside the ordinary tickets with it, and an epic of epics down to its leaves", async () => {
  const served = epicBoard(null);
  await served.api("GET", "/api/tickets", { body: {} });
  const [, queue] = await served.api("POST", "/api/queue", { body: { keys: ["A11-30", "A11-24", "A11-25"], model: "opus", effort: "high" } }) as [number, QueueView];
  assert.deepEqual(queue.entries.map((entry) => entry.ticket.key), ["A11-30", "A11-25", "A11-26", "A11-27"],
    "the ordinary ticket, then A11-24's sub-issues in identifier order; A11-25, named twice, is queued once, and A11-24 is not queued");
  const nested = epicBoard(null);
  const [, deep] = await nested.api("POST", "/api/queue", { body: { keys: ["A11-40"], model: "opus", effort: "high" } }) as [number, QueueView];
  assert.deepEqual(deep.entries.map((entry) => entry.ticket.key), ["A11-25", "A11-26", "A11-27", "A11-41"], "A11-40's sub-issue A11-24 is itself a parent, so its own sub-issues are queued");
  const source: TicketSource = createFakeTracker([{ ...ticket("A11-24"), children: ["A11-25"] }, ticket("A11-25")]);
  await overHttp(async (base) => {
    const answer = await fetch(`${base}/api/queue`, { method: "POST", headers: keyed, body: JSON.stringify({ keys: ["A11-24"], model: "opus", effort: "high" }) });
    assert.equal(answer.status, 200, "not the 400 that queued nothing (A11-429)");
    assert.deepEqual(((await answer.json()) as QueueView).entries.map((entry) => entry.ticket.key), ["A11-25"]);
  }, { source });
});

test("A11-76: Queue its children queues a parent's open sub-issues in their blocking order, read afresh, and wakes the pool", async () => {
  const asked: string[][] = [];
  const served = epicBoard(async (keys) => {
    asked.push([...keys]);
    return new Map([["A11-25", [{ key: "A11-27", state: "started", status: "In Progress", pulls: {} }]], ["A11-26", []], ["A11-27", [{ key: "A11-26", state: "unstarted", status: "Todo", pulls: {} }]]]);
  });
  await served.api("GET", "/api/tickets", { body: {} });
  const [status, answer] = await served.api("POST", "/api/queue-children", { body: { key: "A11-24", model: "sonnet", effort: "max" } }) as [number, QueueChildrenView];
  assert.equal(status, 200);
  assert.deepEqual(answer.keys, ["A11-26", "A11-27", "A11-25"]);
  assert.equal(answer.note, null, "the order is the tracker's, so nothing needs saying");
  assert.deepEqual(answer.queue.entries.map((entry) => [entry.ticket.key, entry.model, entry.effort]), [["A11-26", "sonnet", "max"], ["A11-27", "sonnet", "max"], ["A11-25", "sonnet", "max"]]);
  assert.deepEqual(asked, [["A11-27", "A11-25", "A11-26"]], "the blockers of every child, in one read");
  assert.deepEqual(served.reads, ["A11-24", "A11-26", "A11-27"], "the parent is read afresh, and a child the list holds (A11-25) is not read again");
  assert.deepEqual(served.ticks, ["tick"]);
});

test("A11-76: Queue its children goes by identifier where the tracker gives no order, says so, leaves out a child that is itself a parent, and refuses a ticket with none open", async () => {
  const served = epicBoard(null);
  const [, plain] = await served.api("POST", "/api/queue-children", { body: { key: "A11-24", model: "opus", effort: "high" } }) as [number, QueueChildrenView];
  assert.deepEqual(plain.keys, ["A11-25", "A11-26", "A11-27"]);
  assert.equal(plain.note, "the tracker gives no blocking order, so they are queued in identifier order");
  const [, nested] = await served.api("POST", "/api/queue-children", { body: { key: "A11-40", model: "opus", effort: "high" } }) as [number, QueueChildrenView];
  assert.deepEqual(nested.keys, ["A11-41"]);
  assert.match(String(nested.note), /A11-24 is itself a parent, so not queued: queue its children from its own row/);
  await assert.rejects(served.api("POST", "/api/queue-children", { body: { key: "A11-30", model: "opus", effort: "high" } }), /^Error: A11-30 has no open sub-issues: queue it as it is$/);
  await assert.rejects(served.api("POST", "/api/queue-children", { body: { key: "A11-404", model: "opus", effort: "high" } }), /no ticket A11-404/);
  await assert.rejects(served.api("POST", "/api/queue-children", { body: { key: "A11-24", model: "gpt", effort: "high" } }), /model must be one of/);
});
