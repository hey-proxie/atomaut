/**
 * Tests of the lists read on demand (people, scopes, projects and search) and of the tracker write routes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { TicketsPageView,TicketView } from "../read-routes.types.ts";
import type { ConfigView } from "../read-routes/page-reads.ts";
import { board, ticket } from "./board-fixture.ts";

const HOLDS = { people: [{ id: "dan", name: "Dan Beck", count: 1 }, { id: "ana", name: "Ana Ruiz", count: 2 }], unassigned: 3, total: 6 };
/**
 * The fake a key's own list reads its scopes from, one at a time: the workspace holds thousands of open tickets, past what one answer carries.
 * @param over the source's fields to replace, over those of the fake
 */
const onDemand = (over: Partial<TicketSource> = {}): TicketSource => ({
  assigned: async () => [ticket("NBF-1")], read: async () => null, download: async () => [], people: async () => HOLDS,
  scoped: async (scope, after) => ({ tickets: [ticket(`${scope}-${after ?? "first"}`)], next: after === null ? "c1" : null }), ...over,
});

/**
 * The status of a list read with a query string, from the board the scope or project is asked of.
 * @param served the board to ask
 * @param path the route to ask
 * @param query the query string of the ask
 */
async function statusOfList(served: ReturnType<typeof board>, path: string, query: string): Promise<number> {
  return statusOf(served.api("GET", path, { body: {}, query: new URLSearchParams(query) }));
}

/**
 * The status of an answer a board gives a request.
 * @param answer the answer the board gives, as the board returns it
 */
async function statusOf(answer: Promise<[number, unknown]>): Promise<number> {
  const [status] = await answer;
  return status;
}

test("on demand: the config says the scopes are read one at a time, only where the list is the key's own and the source can read them", async () => {
  const [, own] = await board({ port: 4747, ticketSettings: {}, extra: {}, tracker: onDemand() }).api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(own.scopes, true);
  const [, team] = await board({ port: 4747, ticketSettings: { pick: { team: "A11" } }, extra: {}, tracker: onDemand() }).api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(team.scopes, false, "a team's list holds every ticket of it already");
  const [, bare] = await board({ port: 4747, ticketSettings: {}, extra: {}, tracker: onDemand({ people: undefined }) }).api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(bare.scopes, false, "a source that cannot count who holds the tickets lists what it has");
});

test("on demand: /api/people answers who holds the tickets, read once and kept for the next asks, and never twice at once", async () => {
  let asked = 0;
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: onDemand({ people: async () => { asked += 1; await new Promise((resolve) => setImmediate(resolve)); return HOLDS; } }) });
  const [first, second] = await Promise.all([served.api("GET", "/api/people", { body: {} }), served.api("GET", "/api/people", { body: {} })]);
  assert.deepEqual([first, second], [[200, HOLDS], [200, HOLDS]]);
  await served.api("GET", "/api/people", { body: {} });
  assert.equal(asked, 1, "one read serves the asks that come while it runs and after it");
});

/**
 * The status, keys and next cursor of the first page of `/api/tickets?<list>`, and the keys and next cursor of the page after `c1`.
 * @param served the board to ask
 * @param list the query string of the scope or project to read, without `after`
 */
async function twoPages(served: ReturnType<typeof board>, list: string): Promise<unknown[]> {
  const [status, page] = await served.api("GET", "/api/tickets", { body: {}, query: new URLSearchParams(list) }) as [number, TicketsPageView];
  const [, after] = await served.api("GET", "/api/tickets", { body: {}, query: new URLSearchParams(`${list}&after=c1`) }) as [number, TicketsPageView];
  return [status, page.tickets.map((t) => t.key), page.next, after.tickets.map((t) => t.key), after.next];
}

test("on demand: /api/tickets?assignee= answers a page of that scope with the next cursor, and the tickets join those the parents are read for", async () => {
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: onDemand() });
  assert.deepEqual(await twoPages(served, "assignee=ana"), [200, ["ana-first"], "c1", ["ana-c1"], null]);
});

test("on demand: an instance that lists everything at once answers neither /api/people nor a scope, and /api/tickets without a scope is the list as before", async () => {
  const served = board({ port: 4747, ticketSettings: { pick: { team: "A11" } }, extra: {}, tracker: onDemand() });
  assert.equal(await statusOf(served.api("GET", "/api/people", { body: {} })), 404);
  assert.equal(await statusOfList(served, "/api/tickets", "assignee=ana"), 404);
  const [, list] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.deepEqual(list.map((t) => t.key), ["NBF-1"]);
});

test("on demand: the parents of a scope's tickets are read, as those of the first list are, so the Pick view can nest them", async () => {
  const read: string[] = [];
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: onDemand({ scoped: async () => ({ tickets: [{ ...ticket("NBF-9"), parent: "NBF-8" }], next: null }), read: async (key) => { read.push(key); return ticket(key); } }) });
  await served.api("GET", "/api/tickets", { body: {}, query: new URLSearchParams("assignee=ana") });
  const [, parents] = await served.api("GET", "/api/parents", { body: {} }) as [number, Ticket[]];
  assert.deepEqual([read, parents.map((t) => t.key)], [["NBF-8"], ["NBF-8"]]);
});

/**
 * A source that reads a project at a time and searches, beside the scopes it could read too.
 * @param over the source's fields to replace, over those of the fake
 */
const byProject = (over: Partial<TicketSource> = {}): TicketSource => onDemand({
  projects: async () => [{ id: "p-web", name: "web" }],
  projectPage: async (project, after) => ({ tickets: [ticket(`${project}-${after ?? "first"}`)], next: after === null ? "c1" : null }),
  search: async (text) => [ticket(`found-${text}`)],
  ...over,
});

test("A11-378: a source that reads a project at a time is offered no whole-workspace scope: the config says projects and search, and neither /api/people nor a scope is answered", async () => {
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: byProject() });
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual([config.projects, config.search, config.scopes], [true, true, false]);
  assert.equal(await statusOf(served.api("GET", "/api/people", { body: {} })), 404);
  assert.equal(await statusOfList(served, "/api/tickets", "assignee=anyone"), 404);
  const [, team] = await board({ port: 4747, ticketSettings: { pick: { team: "A11" } }, extra: {}, tracker: byProject() }).api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(team.projects, false, "a team's list holds every ticket of it already");
});

test("A11-378: /api/projects lists the tracker's projects, and /api/tickets?project= answers a page of one with the next cursor", async () => {
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: byProject() });
  assert.deepEqual(await served.api("GET", "/api/projects", { body: {} }), [200, [{ id: "p-web", name: "web" }]]);
  assert.deepEqual(await twoPages(served, "project=web"), [200, ["web-first"], "c1", ["web-c1"], null]);
  const older = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: onDemand() });
  assert.equal(await statusOf(older.api("GET", "/api/projects", { body: {} })), 404);
  assert.equal(await statusOfList(older, "/api/tickets", "project=web"), 404);
});

test("A11-378: /api/search answers the tracker's matches, and a match can be queued as a listed ticket can", async () => {
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: byProject() });
  const [status, found] = await served.api("GET", "/api/search", { body: {}, query: new URLSearchParams("q=VE-9") }) as [number, TicketView[]];
  assert.deepEqual([status, found.map((t) => t.key)], [200, ["found-VE-9"]]);
  const [queued] = await served.api("POST", "/api/queue", { body: { keys: ["found-VE-9"], model: "opus", effort: "high" } });
  assert.equal(queued, 200);
  const blind = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: onDemand() });
  assert.equal(await statusOfList(blind, "/api/search", "q=x"), 404, "a tracker that cannot search is not asked");
});

test("A11-476: /api/search with closed=1 asks the tracker for closed tickets too, and without it for open ones only", async () => {
  const asked: unknown[] = [];
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: byProject({ search: async (text, options) => { asked.push(options); return [ticket(`found-${text}`)]; } }) });
  assert.equal(await statusOfList(served, "/api/search", "q=x&closed=1"), 200);
  assert.equal(await statusOfList(served, "/api/search", "q=x"), 200);
  assert.deepEqual(asked, [{ closed: true }, {}]);
});

test("A11-476: the board serves the tracker write routes through its tracker source, and refuses one without confirm", async () => {
  const tracker = createFakeTracker([ticket("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  assert.deepEqual(await served.api("POST", "/api/tracker/NBF-1/comment", { body: { body: "Checked.", confirm: true } }), [200, { key: "NBF-1" }]);
  assert.deepEqual(tracker.comments, [{ key: "NBF-1", text: "Checked." }]);
  assert.equal(await statusOf(served.api("POST", "/api/tracker/NBF-1/comment", { body: { body: "Again." } })), 400);
  assert.equal(tracker.comments.length, 1);
});

test("HEY-248: removing the blocks relation through the board's route lets go of the wait its blocked run was queued for, and the pool is woken", async () => {
  const tracker = createFakeTracker([ticket("NBF-1"), ticket("NBF-2")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  served.queueTickets([ticket("NBF-2")], { model: "sonnet", effort: "high" }, { plan: false });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, stoppedForBlocker: { at: 1, keys: ["NBF-1", "NBF-3"], others: [] } })) });
  const ticksBefore = served.ticks.length;
  const [status] = await served.api("POST", "/api/tracker/NBF-1/unlink", { body: { other: "NBF-2", kind: "blocks", reason: "its lease ended", confirm: true } });
  assert.equal(status, 200);
  const stopped = served.store.get().entries.find((entry) => entry.ticket.key === "NBF-2")?.stoppedForBlocker;
  assert.deepEqual([stopped?.keys, stopped?.released?.map(({ key, by }) => [key, by])], [["NBF-3"], [["NBF-1", "unlink"]]]);
  assert.ok(served.ticks.length > ticksBefore, "the pool was woken");
});
