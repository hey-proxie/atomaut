/**
 * Tests of the tickets another instance holds: marked taken in the list, refused when queued, and read again from the tracker before they are queued.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { runStatus } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { dismiss as dismissRun } from "../queue/queue-entries-and-outcomes.ts";
import type { QueueView } from "../queue-view/queue-view.ts";
import type { QueueEntryView } from "../queue-view/queue-view.types.ts";
import type { TicketView } from "../read-routes.types.ts";
import { claimantOf } from "../settings/instance-identity.ts";
import { board, inProgress, queueFinished, ticket, trackerClaimedBy } from "./board-fixture.ts";
import type { ErrorBody } from "./http-access.types.ts";

/** Queues NBF-1 on board `served`: the answer's status, and its refusal's sentence, when it has one. */
async function queueNbf1(served: ReturnType<typeof board>): Promise<[number, string | undefined]> {
  const [status, answer] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } }) as [number, ErrorBody];
  return [status, answer.error];
}

/** The taken mark of the first ticket the page lists on board `served`, or undefined where no other instance holds it. */
async function takenOf(served: ReturnType<typeof board>): Promise<string | undefined> {
  const [first] = await listedTickets(served);
  return first.taken;
}

/** The tickets the page lists on board `served`, each with `taken` where another instance holds it. */
async function listedTickets(served: ReturnType<typeof board>): Promise<TicketView[]> {
  const [, listed] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  return listed;
}

test("A11-144: a ticket another instance holds is marked taken in the list, and queueing it is refused with 409 naming its state and the claimant", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1"), ticket("NBF-2")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  const [, listed] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.equal(present(listed.find((t) => t.key === "NBF-1"), "the listed ticket NBF-1").taken, "In Progress");
  assert.equal(present(listed.find((t) => t.key === "NBF-2"), "the listed ticket NBF-2").taken, undefined, "a ticket no state marks is not taken");
  const [status, refused] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } }) as [number, ErrorBody];
  assert.equal(status, 409);
  assert.equal(refused.error, "NBF-1 is In Progress in the tracker and desk.99999999 claimed it, so another instance holds it");
  const [queuedStatus] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-2"], model: "sonnet", effort: "high" } });
  assert.equal(queuedStatus, 200, "a ticket that is not taken queues as before");
});

test("A11-144: a state the team's takenStates names marks its claimed tickets taken, even without the started type", async () => {
  const planned = { ...ticket("NBF-2"), status: "Planned" } as Ticket;
  const tracker = trackerClaimedBy(["NBF-2"], [planned]);
  const served = board({ port: 4747, ticketSettings: { providers: { tracker: { provider: "linear", takenStates: ["Planned"] } } }, extra: {}, tracker });
  const [, listed] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.equal(listed[0].taken, "Planned");
  const other = board({ port: 4747, ticketSettings: { providers: { tracker: { provider: "linear", takenStates: [] } } }, extra: {}, tracker });
  const [, unlisted] = await other.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.equal(unlisted[0].taken, undefined, "an empty list takes no state that is not started");
});

test("A11-144: a ticket this instance holds a run for is not marked taken, though the tracker now shows it In Progress under another instance's claim", async () => {
  const tracker = createFakeTracker([ticket("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  await served.api("GET", "/api/tickets", { body: {} });
  const [queued] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  assert.equal(queued, 200);
  tracker.seed({ ...present(tracker.ticketOf("NBF-1"), "the tracker ticket of NBF-1"), status: "In Progress", statusType: "started" });
  tracker.setClaimant("NBF-1", "desk.99999999");
  const [, listed] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.equal(listed[0].taken, undefined, "this instance's own run holds it");
});

test("A11-168: a ticket In Progress from this instance's own dismissed run, claimed by this instance, is listed free and is queued", async () => {
  const tracker = createFakeTracker([inProgress("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  tracker.setClaimant("NBF-1", claimantOf(served.settings));
  const [, listed] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.equal(listed[0].taken, undefined, "its latest claim names this instance");
  const [status, queue] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } }) as [number, QueueView];
  assert.equal(status, 200);
  assert.deepEqual(queue.entries.map((entry) => entry.ticket.key), ["NBF-1"]);
});

test("A11-173: a stopped partial run on a plan with no remaining step is dismissed and its In Progress ticket, claimed by this instance, is queued again with no state move", async () => {
  const tracker = createFakeTracker([inProgress("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  tracker.setClaimant("NBF-1", claimantOf(served.settings));
  const url = "https://github.com/a11ign/agent-org/pull/1816";
  await queueFinished(served, { kind: "ready-pr", prs: [{ repo: "agent-org", url }], partial: "the docs" });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, pullStates: { [url]: "merged" as const }, partial: "the docs", planSteps: 0, declared: { kind: "partial" as const, remains: "the docs", urls: [url] } })) });
  assert.equal(runStatus(served.store.get().entries[0]), "needs-you", "the plan has no remaining step, so the run stops for a person");
  served.store.set(dismissRun(served.store.get(), "NBF-1"));
  assert.deepEqual(served.store.get().entries, [], "Dismiss takes it off the board");
  const before = tracker.ticketOf("NBF-1");
  const [status, queue] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } }) as [number, QueueView];
  assert.equal(status, 200, "queued again with no one moving the ticket in the tracker");
  assert.deepEqual(queue.entries.map((entry) => [entry.ticket.key, entry.phase]), [["NBF-1", "queued"]]);
  assert.deepEqual(tracker.ticketOf("NBF-1"), before, "and the ticket is in the state it was in");
});

test("A11-168: a ticket In Progress with no claim at all, moved there by hand, is not taken and is queued", async () => {
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: createFakeTracker([inProgress("NBF-1")]) });
  const [, listed] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.equal(listed[0].taken, undefined);
  const [status] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  assert.equal(status, 200);
});

test("A11-168: a ticket the list read as In Progress under another's claim, moved to Todo since, is read again and queued", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  const [, listed] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.equal(listed[0].taken, "In Progress");
  tracker.seed({ ...ticket("NBF-1") });
  const [status, queue] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } }) as [number, QueueView];
  assert.equal(status, 200, "the tracker says Todo now, so the page's old copy does not refuse it");
  assert.deepEqual(queue.entries.map((entry) => entry.ticket.key), ["NBF-1"]);
  const [, own] = await served.api("GET", "/api/queue/NBF-1", { body: {} }) as [number, QueueEntryView];
  assert.equal(own.entry.ticket.status, "Backlog", "and the entry holds the fresh copy");
});

test("A11-168: a ticket the list read as claimed by another instance, claimed by this one since, is read again and queued", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  await served.api("GET", "/api/tickets", { body: {} });
  tracker.setClaimant("NBF-1", claimantOf(served.settings));
  const [status] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  assert.equal(status, 200);
});

test("A11-168: a tracker that cannot be asked who holds a ticket answers 503 naming why, never taken, and a list whose claims cannot be read marks nothing taken", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  assert.equal(await takenOf(served), "In Progress");
  tracker.claims = async () => { throw new Error("Linear answered 502"); };
  assert.deepEqual(await queueNbf1(served), [503, "could not ask the tracker who holds NBF-1: Linear answered 502"]);
  assert.deepEqual(served.store.get().entries, [], "nothing was queued");
  assert.equal(await takenOf(served), undefined, "a claim that could not be read is not another instance's");
  assert.deepEqual(await queueNbf1(served), [503, "could not ask the tracker who holds NBF-1: Linear answered 502"], "and the queue does not take the empty answer for a free ticket: it asks again, and says it could not");
});

test("A11-168: a ticket in work the list never read a claim for is read again before it is queued, and one the tracker has none of is not a 503", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  assert.deepEqual(await queueNbf1(served), [409, "NBF-1 is In Progress in the tracker and desk.99999999 claimed it, so another instance holds it"], "no list was read, so the board's copy knew nothing");
  const vanishing: TicketSource = { assigned: async () => [inProgress("NBF-1")], read: async () => null, download: async () => [] };
  const gone = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: vanishing });
  await listedTickets(gone);
  await assert.rejects(gone.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } }), /no ticket NBF-1/);
});

test("A11-168: a tracker whose ticket read fails answers 503 too, and a tracker with no claims takes no ticket", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  await served.api("GET", "/api/tickets", { body: {} });
  tracker.read = async () => { throw new Error("Linear is down"); };
  assert.deepEqual(await queueNbf1(served), [503, "could not ask the tracker who holds NBF-1: Linear is down"]);
  const bare: TicketSource = { assigned: async () => [inProgress("NBF-2")], read: async () => inProgress("NBF-2"), download: async () => [] };
  const bareServed = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: bare });
  const [, listed] = await bareServed.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.equal(listed[0].taken, undefined, "a source that cannot name a claimant takes nothing");
});
