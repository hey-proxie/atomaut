// no-token: gh -- Linear and the pool are injected; the one server listens on 127.0.0.1 for the length of a test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { claimantOf, parseTicketSettings } from "./settings.ts";
import { runStatus } from "./board-view/pull-status-and-notes.ts";
import { dismiss as dismissRun } from "./queue/queue-entries-and-outcomes.ts";
import { refusal } from "./local-http.ts";
import { logEvent } from "./queue/run-log.ts";
import { createBoard } from "./server.ts";
import type { Ticket, TicketSource } from "./source.ts";
import { createFakeTracker } from "../plugins/fakes/tracker.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { flakesPath, recordFlakes } from "./flakes.ts";
import {
  KEY, READY_PR, board, inProgress, listedTickets, planningBoard, queueFinished, queueNbf1,
  ticket, trackerClaimedBy,
} from "./server.test.support.ts";

test("A11-219: /api/queue sends a run's worker, and its own read sends its planned steps, current step and event log, which the server's own queueing began", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", {});
  await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" });
  const plannedSteps = [{ n: 1, title: "Read the queue" }, { n: 2, title: "Record it" }];
  const worker = { instance: "agents", host: "agents-host" };
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, plannedSteps, currentStep: 2, worker })) });
  const [status, queue] = await served.api("GET", "/api/queue", {}) as [number, any];
  assert.equal(status, 200);
  assert.deepEqual([queue.entries[0].plannedSteps, queue.entries[0].currentStep, queue.entries[0].worker, queue.runLog], [undefined, undefined, worker, undefined], "the list sends the worker and leaves the rest to the run's own read (A11-270)");
  const [ownStatus, own] = await served.api("GET", "/api/queue/NBF-1", {}) as [number, any];
  assert.equal(ownStatus, 200);
  assert.deepEqual([own.entry.plannedSteps, own.entry.currentStep, own.entry.worker], [plannedSteps, 2, worker]);
  assert.deepEqual(own.runLog, [{ at: 7, kind: "queued", model: "sonnet", effort: "high", planFirst: false }]);
});

test("A11-543: queuing a ticket again on another model changes its record, keeps its place, and the answer reads what the record holds", async () => {
  const ticketBoard = board();
  await ticketBoard.api("GET", "/api/tickets", {});
  await ticketBoard.api("POST", "/api/queue", { keys: ["NBF-1"], model: "opus", effort: "medium" });
  const batch = { ...ticketBoard.store.get().entries[0], batch: "b7-0" };
  ticketBoard.store.set({ ...ticketBoard.store.get(), entries: [batch] });
  const [status, answer] = await ticketBoard.api("POST", "/api/queue", { keys: ["NBF-1", "NBF-2"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(status, 200);
  assert.deepEqual(answer.choices, [{ key: "NBF-1", outcome: "changed", model: "sonnet", effort: "high", from: { model: "opus", effort: "medium" } }, { key: "NBF-2", outcome: "queued", model: "sonnet", effort: "high" }]);
  const [one, two] = ticketBoard.store.get().entries;
  assert.deepEqual([one.ticket.key, one.model, one.effort, one.batch, two.model, two.effort], ["NBF-1", "sonnet", "high", "b7-0", "sonnet", "high"]);
  const [, own] = await ticketBoard.api("GET", "/api/queue/NBF-1", {}) as [number, any];
  const requeued = own.runLog.filter((event: any) => event.kind === "requeued");
  assert.deepEqual(requeued, [{ kind: "requeued", why: "choice", from: { model: "opus", effort: "medium" }, to: { model: "sonnet", effort: "high" }, at: 7 }]);
  const [, again] = await ticketBoard.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  assert.deepEqual(again.choices, [{ key: "NBF-1", outcome: "unchanged", model: "sonnet", effort: "high" }]);
});

test("A11-543: a queue request that says keepExisting leaves a ticket already queued on its own model, and answers that nothing changed", async () => {
  const ticketBoard = board();
  await ticketBoard.api("GET", "/api/tickets", {});
  await ticketBoard.api("POST", "/api/queue", { keys: ["NBF-1"], model: "opus", effort: "medium" });
  const [, answer] = await ticketBoard.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high", keepExisting: true }) as [number, any];
  assert.deepEqual(answer.choices, [{ key: "NBF-1", outcome: "unchanged", model: "opus", effort: "medium" }]);
  assert.deepEqual([ticketBoard.store.get().entries[0].model, ticketBoard.store.get().entries[0].effort], ["opus", "medium"]);
});

test("A11-543: the board's own queueing (a sweep, a writer run, queue-children) leaves a ticket already on the queue on its own model", async () => {
  const ticketBoard = board();
  await ticketBoard.api("GET", "/api/tickets", {});
  await ticketBoard.api("POST", "/api/queue", { keys: ["NBF-1"], model: "opus", effort: "medium" });
  const choices = ticketBoard.queueTickets([ticket("NBF-1")], { model: "sonnet", effort: "high" }, { plan: false });
  assert.deepEqual([choices, ticketBoard.store.get().entries.map(({ model, effort }) => [model, effort]), ticketBoard.store.get().runLog?.["NBF-1"]?.length], [[], [["opus", "medium"]], 1]);
});

test("A11-543: a ticket queued again while it runs answers that the change applies from its next round", async () => {
  const ticketBoard = board();
  await ticketBoard.api("GET", "/api/tickets", {});
  await ticketBoard.api("POST", "/api/queue", { keys: ["NBF-1"], model: "opus", effort: "medium" });
  ticketBoard.store.set({ ...ticketBoard.store.get(), entries: ticketBoard.store.get().entries.map((entry) => ({ ...entry, phase: "running" as const })) });
  const [, answer] = await ticketBoard.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  assert.deepEqual(answer.choices, [{ key: "NBF-1", outcome: "next-round", model: "sonnet", effort: "high", from: { model: "opus", effort: "medium" } }]);
  assert.deepEqual([ticketBoard.store.get().entries[0].phase, ticketBoard.store.get().entries[0].model], ["running", "sonnet"]);
});

test("/api/parents reads the parents of the person's tickets that are not the person's own, and leaves out one it cannot read", async () => {
  const dir = tmpDir("ticket-server-parents-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: dir });
  const reads: string[] = [];
  const child = (key: string, parent: string | null) => ({ ...ticket(key), parent });
  const source: TicketSource = {
    assigned: async () => [child("VE-65", "NBF-1917"), child("NBF-1936", "NBF-1917"), child("NBF-1", null), child("NBF-2", "NBF-1"), child("VAL-11", "NBF-404"), child("X-1", "NBF-500")],
    read: async (key) => {
      reads.push(key);
      if (key === "NBF-500") throw new Error("Linear answered 500");
      return key === "NBF-1917" ? child("NBF-1917", null) : null;
    },
    download: async () => [],
  };
  const pool = { tick: async () => {}, reviewNewHeads: () => {}, stopWriterRun: () => {}, stop: () => {}, close: async () => {}, dismiss: async () => {}, remove: async () => {}, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: () => {}, respond: async () => {} };
  const { api } = createBoard({ settings, source, codeHost: createFakeCodeHost(), key: KEY, queuePath: join(dir, "queue.json"), choicePath: join(dir, "choice.json"), pool, now: () => 7 });
  await api("GET", "/api/tickets", {});
  const [status, parents] = await api("GET", "/api/parents", {}) as [number, Ticket[]];
  assert.equal(status, 200);
  assert.deepEqual(parents.map((p) => p.key), ["NBF-1917"]);
  assert.deepEqual(reads, ["NBF-1917", "NBF-404", "NBF-500"], "each missing parent once, and never NBF-1, which is the person's own");
});

test("a request to another host is refused, and so is a write from another origin", () => {
  assert.equal(refusal({ headers: { host: "127.0.0.1:4747" }, method: "GET" }, 4747), null);
  assert.equal(refusal({ headers: { host: "localhost:4747" }, method: "POST", origin: undefined } as any, 4747), null);
  assert.match(String(refusal({ headers: { host: "evil.example:4747" }, method: "GET" }, 4747)), /own host/, "a DNS-rebound name is refused");
  assert.match(String(refusal({ headers: { host: "127.0.0.1:4747", origin: "https://evil.example" }, method: "POST" }, 4747)), /another origin/);
  assert.equal(refusal({ headers: { host: "127.0.0.1:4747", origin: "http://127.0.0.1:4747" }, method: "POST" }, 4747), null);
});

test("queueing takes the tickets you selected with the model and effort sent, no repository until the worker chooses one, and wakes the pool", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", {});
  const [status, queue] = await served.api("POST", "/api/queue", { keys: ["NBF-2", "VE-9"], model: "opus", effort: "max" }) as [number, any];
  assert.equal(status, 200);
  assert.deepEqual(queue.entries.map((e: any) => [e.ticket.key, e.repos, e.model, e.effort]), [
    ["NBF-2", [], "opus", "max"],
    ["VE-9", [], "opus", "max"],
  ], "VE-9 was not in the assigned list, so it was read by key");
  assert.ok(existsSync(join(served.dir, "queue.json")));
  assert.deepEqual(served.ticks, ["tick"]);
  const [, config] = await served.api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual(config.choice, { model: "opus", effort: "high", planModel: "opus", planEffort: "high" }, "the settings decide new runs; queueing does not change them");
});

test("the settings save the part of the choice they name, keep the other part, refuse an unknown or empty change, and wake nothing", async () => {
  const served = board();
  const [, model] = await served.api("POST", "/api/choice", { model: "sonnet" }) as [number, any];
  assert.deepEqual(model, { choice: { model: "sonnet", effort: "high", planModel: "opus", planEffort: "high" } });
  const [, effort] = await served.api("POST", "/api/choice", { effort: "max" }) as [number, any];
  assert.deepEqual(effort, { choice: { model: "sonnet", effort: "max", planModel: "opus", planEffort: "high" } }, "a change to the effort keeps the model saved before it");
  await assert.rejects(served.api("POST", "/api/choice", { model: "gpt" }), /model must be one of/);
  await assert.rejects(served.api("POST", "/api/choice", { effort: "huge" }), /effort must be one of/);
  await assert.rejects(served.api("POST", "/api/choice", {}), /name a model or an effort/);
  const [, config] = await served.api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual(config.choice, { model: "sonnet", effort: "max", planModel: "opus", planEffort: "high" });
  assert.deepEqual(served.ticks, [], "a setting for new runs wakes nothing");
});

test("a saved model or effort the board no longer offers falls back, so queueing with the settings is never refused", async () => {
  const served = board();
  writeFileSync(join(served.dir, "choice.json"), JSON.stringify({ model: "gpt-9", effort: "max", planModel: "sonnet", planEffort: "huge" }));
  const [, config] = await served.api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual(config.choice, { model: "opus", effort: "max", planModel: "sonnet", planEffort: "high" });
});

test("planning has its own model and effort in the settings, opus at high until changed, and changing it leaves the run's alone", async () => {
  const served = board();
  const [, before] = await served.api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual([before.choice.planModel, before.choice.planEffort], ["opus", "high"]);
  await served.api("POST", "/api/choice", { model: "sonnet" });
  const [, saved] = await served.api("POST", "/api/choice", { planEffort: "max" }) as [number, any];
  assert.deepEqual(saved.choice, { model: "sonnet", effort: "high", planModel: "opus", planEffort: "max" });
  await assert.rejects(served.api("POST", "/api/choice", { planModel: "gpt" }), /model must be one of/);
});

test("queueing with plan first plans each ticket without a plan of its own, on the planning model and effort, and leaves the others to be worked", async () => {
  const served = planningBoard();
  await served.api("GET", "/api/tickets", {});
  await served.api("POST", "/api/choice", { planModel: "opus", planEffort: "max" });
  const [, queue] = await served.api("POST", "/api/queue", { keys: ["NBF-1", "NBF-2"], model: "sonnet", effort: "high", plan: true }) as [number, any];
  assert.deepEqual(queue.entries.map((e: any) => [e.ticket.key, e.model, e.plan ?? null]), [["NBF-1", "sonnet", null], ["NBF-2", "sonnet", { model: "opus", effort: "max" }]]);
  const [, config] = await served.api("GET", "/api/config", {}) as [number, any];
  assert.equal(config.planner, true, "the page is told this board plans");
});

test("the tickets one press of Queue plans first are one batch when the planner names {keys}, and each is planned alone when it names only {key}", async () => {
  for (const [run, batches] of [["plan {keys} into {dir}", ["b7-0", "b7-0"]], ["plan {key} into {dir}", [null, null]]] as const) {
    const served = planningBoard(async () => null, run);
    await served.api("GET", "/api/tickets", {});
    const [, queue] = await served.api("POST", "/api/queue", { keys: ["NBF-1", "NBF-2", "NBF-3"], model: "sonnet", effort: "high", plan: true }) as [number, any];
    assert.deepEqual(queue.entries.slice(1).map((e: any) => e.batch ?? null), batches, run);
    assert.equal(queue.entries[0].batch, undefined, "a ticket with a plan of its own is in no batch");
  }
});

test("A11-144: a ticket another instance holds is marked taken in the list, and queueing it is refused with 409 naming its state and the claimant", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1"), ticket("NBF-2")]);
  const served = board(4747, {}, {}, tracker);
  const [, listed] = await served.api("GET", "/api/tickets", {}) as [number, any];
  assert.equal(listed.find((t: any) => t.key === "NBF-1").taken, "In Progress");
  assert.equal(listed.find((t: any) => t.key === "NBF-2").taken, undefined, "a ticket no state marks is not taken");
  const [status, refused] = await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(status, 409);
  assert.equal(refused.error, "NBF-1 is In Progress in the tracker and desk.99999999 claimed it, so another instance holds it");
  const [queuedStatus] = await served.api("POST", "/api/queue", { keys: ["NBF-2"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(queuedStatus, 200, "a ticket that is not taken queues as before");
});

test("A11-144: a state the team's takenStates names marks its claimed tickets taken, even without the started type", async () => {
  const planned = { ...ticket("NBF-2"), status: "Planned" } as Ticket;
  const tracker = trackerClaimedBy(["NBF-2"], [planned]);
  const served = board(4747, { providers: { tracker: { provider: "linear", takenStates: ["Planned"] } } }, {}, tracker);
  const [, listed] = await served.api("GET", "/api/tickets", {}) as [number, any];
  assert.equal(listed[0].taken, "Planned");
  const other = board(4747, { providers: { tracker: { provider: "linear", takenStates: [] } } }, {}, tracker);
  const [, unlisted] = await other.api("GET", "/api/tickets", {}) as [number, any];
  assert.equal(unlisted[0].taken, undefined, "an empty list takes no state that is not started");
});

test("A11-144: a ticket this instance holds a run for is not marked taken, though the tracker now shows it In Progress under another instance's claim", async () => {
  const tracker = createFakeTracker([ticket("NBF-1")]);
  const served = board(4747, {}, {}, tracker);
  await served.api("GET", "/api/tickets", {});
  const [queued] = await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(queued, 200);
  tracker.seed({ ...tracker.ticketOf("NBF-1")!, status: "In Progress", statusType: "started" });
  tracker.setClaimant("NBF-1", "desk.99999999");
  const [, listed] = await served.api("GET", "/api/tickets", {}) as [number, any];
  assert.equal(listed[0].taken, undefined, "this instance's own run holds it");
});

test("A11-168: a ticket In Progress from this instance's own dismissed run, claimed by this instance, is listed free and is queued", async () => {
  const tracker = createFakeTracker([inProgress("NBF-1")]);
  const served = board(4747, {}, {}, tracker);
  tracker.setClaimant("NBF-1", claimantOf(served.settings));
  const [, listed] = await served.api("GET", "/api/tickets", {}) as [number, any];
  assert.equal(listed[0].taken, undefined, "its latest claim names this instance");
  const [status, queue] = await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(status, 200);
  assert.deepEqual(queue.entries.map((e: any) => e.ticket.key), ["NBF-1"]);
});

test("A11-173: a stopped partial run on a plan with no remaining step is dismissed and its In Progress ticket, claimed by this instance, is queued again with no state move", async () => {
  const tracker = createFakeTracker([inProgress("NBF-1")]);
  const served = board(4747, {}, {}, tracker);
  tracker.setClaimant("NBF-1", claimantOf(served.settings));
  const url = "https://github.com/a11ign/agent-org/pull/1816";
  await queueFinished(served, { kind: "ready-pr", prs: [{ repo: "agent-org", url }], partial: "the docs" });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, pullStates: { [url]: "merged" as const }, partial: "the docs", planSteps: 0 })) });
  assert.equal(runStatus(served.store.get().entries[0]), "needs-you", "the plan has no remaining step, so the run stops for a person");
  served.store.set(dismissRun(served.store.get(), "NBF-1"));
  assert.deepEqual(served.store.get().entries, [], "Dismiss takes it off the board");
  const before = tracker.ticketOf("NBF-1");
  const [status, queue] = await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(status, 200, "queued again with no one moving the ticket in the tracker");
  assert.deepEqual(queue.entries.map((e: any) => [e.ticket.key, e.phase]), [["NBF-1", "queued"]]);
  assert.deepEqual(tracker.ticketOf("NBF-1"), before, "and the ticket is in the state it was in");
});

test("A11-168: a ticket In Progress with no claim at all, moved there by hand, is not taken and is queued", async () => {
  const served = board(4747, {}, {}, createFakeTracker([inProgress("NBF-1")]));
  const [, listed] = await served.api("GET", "/api/tickets", {}) as [number, any];
  assert.equal(listed[0].taken, undefined);
  const [status] = await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(status, 200);
});

test("A11-168: a ticket the list read as In Progress under another's claim, moved to Todo since, is read again and queued", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board(4747, {}, {}, tracker);
  const [, listed] = await served.api("GET", "/api/tickets", {}) as [number, any];
  assert.equal(listed[0].taken, "In Progress");
  tracker.seed({ ...ticket("NBF-1") });
  const [status, queue] = await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(status, 200, "the tracker says Todo now, so the page's old copy does not refuse it");
  assert.deepEqual(queue.entries.map((e: any) => e.ticket.key), ["NBF-1"]);
  const [, own] = await served.api("GET", "/api/queue/NBF-1", {}) as [number, any];
  assert.equal(own.entry.ticket.status, "Backlog", "and the entry holds the fresh copy");
});

test("A11-168: a ticket the list read as claimed by another instance, claimed by this one since, is read again and queued", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board(4747, {}, {}, tracker);
  await served.api("GET", "/api/tickets", {});
  tracker.setClaimant("NBF-1", claimantOf(served.settings));
  const [status] = await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(status, 200);
});

test("A11-168: a tracker that cannot be asked who holds a ticket answers 503 naming why, never taken, and a list whose claims cannot be read marks nothing taken", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board(4747, {}, {}, tracker);
  assert.equal((await listedTickets(served))[0].taken, "In Progress");
  tracker.claims = async () => { throw new Error("Linear answered 502"); };
  assert.deepEqual(await queueNbf1(served), [503, "could not ask the tracker who holds NBF-1: Linear answered 502"]);
  assert.deepEqual(served.store.get().entries, [], "nothing was queued");
  assert.equal((await listedTickets(served))[0].taken, undefined, "a claim that could not be read is not another instance's");
  assert.deepEqual(await queueNbf1(served), [503, "could not ask the tracker who holds NBF-1: Linear answered 502"], "and the queue does not take the empty answer for a free ticket: it asks again, and says it could not");
});

test("A11-168: a ticket in work the list never read a claim for is read again before it is queued, and one the tracker has none of is not a 503", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board(4747, {}, {}, tracker);
  assert.deepEqual(await queueNbf1(served), [409, "NBF-1 is In Progress in the tracker and desk.99999999 claimed it, so another instance holds it"], "no list was read, so the board's copy knew nothing");
  const vanishing: TicketSource = { assigned: async () => [inProgress("NBF-1")], read: async () => null, download: async () => [] };
  const gone = board(4747, {}, {}, vanishing);
  await listedTickets(gone);
  await assert.rejects(gone.api("POST", "/api/queue", { keys: ["NBF-1"], model: "sonnet", effort: "high" }), /no ticket NBF-1/);
});

test("A11-168: a tracker whose ticket read fails answers 503 too, and a tracker with no claims takes no ticket", async () => {
  const tracker = trackerClaimedBy(["NBF-1"], [inProgress("NBF-1")]);
  const served = board(4747, {}, {}, tracker);
  await served.api("GET", "/api/tickets", {});
  tracker.read = async () => { throw new Error("Linear is down"); };
  assert.deepEqual(await queueNbf1(served), [503, "could not ask the tracker who holds NBF-1: Linear is down"]);
  const bare: TicketSource = { assigned: async () => [inProgress("NBF-2")], read: async () => inProgress("NBF-2"), download: async () => [] };
  const bareServed = board(4747, {}, {}, bare);
  const [, listed] = await bareServed.api("GET", "/api/tickets", {}) as [number, any];
  assert.equal(listed[0].taken, undefined, "a source that cannot name a claimant takes nothing");
});

test("queueing without plan first, or on a board that does not plan, plans nothing", async () => {
  const served = planningBoard();
  await served.api("GET", "/api/tickets", {});
  const [, queue] = await served.api("POST", "/api/queue", { keys: ["NBF-2"], model: "sonnet", effort: "high" }) as [number, any];
  assert.equal(queue.entries[0].plan, undefined);
  const plain = board();
  await plain.api("GET", "/api/tickets", {});
  const [, unplanned] = await plain.api("POST", "/api/queue", { keys: ["NBF-2"], model: "opus", effort: "high", plan: true }) as [number, any];
  assert.equal(unplanned.entries[0].plan, undefined, "a machine with no planner plans nothing, whatever the page asks");
  const [, config] = await plain.api("GET", "/api/config", {}) as [number, any];
  assert.equal(config.planner, false);
  const noAttach = planningBoard(null);
  const [, told] = await noAttach.api("GET", "/api/config", {}) as [number, any];
  assert.equal(told.planner, false, "a tracker that cannot take a plan is not offered planning");
});

test("an unknown model or an unknown ticket is refused, and nothing is queued", async () => {
  const served = board();
  await assert.rejects(served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "gpt", effort: "high" }), /model must be one of/);
  await assert.rejects(served.api("POST", "/api/queue", { keys: ["NOPE-1"], model: "opus", effort: "high" }), /no ticket NOPE-1/);
  assert.deepEqual(served.store.get().entries, []);
});

test("an amend is held to the rules queueing uses: an unknown model or effort is refused and the entry is unchanged", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", {});
  await served.api("POST", "/api/queue", { keys: ["NBF-1"], model: "opus", effort: "high" });
  const before = JSON.stringify(served.store.get());
  await assert.rejects(served.api("POST", "/api/queue/NBF-1/amend", { model: "gpt" }), /model must be one of/);
  await assert.rejects(served.api("POST", "/api/queue/NBF-1/amend", { effort: "extreme" }), /effort must be one of/);
  assert.equal(JSON.stringify(served.store.get()), before);
  await served.api("POST", "/api/queue/NBF-1/amend", { model: "sonnet" });
  assert.deepEqual(served.store.get().entries.map((e) => [e.model, e.effort]), [["sonnet", "high"]]);
});

test("the board's queue starts paused, and Start and Pause go through the API", async () => {
  const served = board();
  const [, queue] = await served.api("GET", "/api/queue", {}) as [number, any];
  assert.equal(queue.paused, true);
  await served.api("POST", "/api/paused", { paused: false });
  assert.equal(served.store.get().paused, false);
  assert.deepEqual(served.ticks, ["tick"], "starting wakes the pool");
  await assert.rejects(served.api("POST", "/api/paused", { paused: "no" }), /true or false/);
  await served.api("POST", "/api/paused", { paused: true });
  assert.equal(served.store.get().paused, true);
});

test("A11-257: /api/interventions answers the last 7 days and today's total, from the Needs-you cards and the fixes recorded", async () => {
  const noon = Date.UTC(2026, 9, 26, 12);
  const served = board(4747, {}, { now: () => noon });
  const [status, empty] = await served.api("GET", "/api/interventions", {}) as [number, any];
  assert.equal(status, 200);
  assert.equal(empty.today, 0);
  assert.deepEqual(empty.days.map((day: { date: string }) => day.date), ["2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26"]);
  assert.deepEqual(empty.days.map((day: { total: number }) => day.total), [0, 0, 0, 0, 0, 0, 0]);
  served.store.set(logEvent(served.store.get(), "NBF-1", noon - 86_400_000, { kind: "needs-you", reason: "outward-facing: post the note?" }));
  const [fixed, after] = await served.api("POST", "/api/interventions", { what: "restarted the stuck pool by hand", key: "NBF-1" }) as [number, any];
  assert.equal(fixed, 200);
  assert.equal(after.today, 1, "the answer to a record is the view after it");
  const [, read] = await served.api("GET", "/api/interventions", {}) as [number, any];
  assert.deepEqual(read.days.slice(-2), [{ date: "2026-10-25", needsYou: 1, fixes: 0, total: 1, standoffs: 0, autoAnswers: 0, personAnswers: 0 }, { date: "2026-10-26", needsYou: 0, fixes: 1, total: 1, standoffs: 0, autoAnswers: 0, personAnswers: 0 }]);
  assert.equal("interventions" in ((await served.api("GET", "/api/queue", {}))[1] as object), false, "the queue's own answer does not carry the tally");
});

test("A11-300: /api/flakes lists the tests that flaked three times in seven days, from flakes.json in the board's state, and no other", async () => {
  const noon = Date.UTC(2026, 9, 26, 12);
  const served = board(4747, {}, { now: () => noon });
  const [status, empty] = await served.api("GET", "/api/flakes", {}) as [number, any];
  assert.deepEqual([status, empty], [200, { limit: 3, days: 7, tests: [] }], "no log: nothing to fix");
  const flake = (test: string, days: number) => ({ test, check: "suite (2)", run: `https://github.com/a11ign/agent-org/actions/runs/${days}/job/1`, head: "fc707690".padEnd(40, "0"), pull: "https://github.com/a11ign/agent-org/pull/1946", at: noon - days * 86_400_000 });
  recordFlakes(flakesPath(served.settings.stateDir), [flake("a.test.ts > three", 0), flake("a.test.ts > three", 2), flake("a.test.ts > three", 4), flake("b.test.ts > two", 0), flake("b.test.ts > two", 1)], noon);
  const [, listed] = await served.api("GET", "/api/flakes", {}) as [number, any];
  assert.deepEqual(listed.tests.map(({ test, count }: { test: string; count: number }) => [test, count]), [["a.test.ts > three", 3]]);
});

test("A11-300: /api/flakes says when flakes.json cannot be read, and does not read it as no flaky test", async () => {
  const served = board(4747, {}, { now: () => Date.UTC(2026, 9, 26, 12) });
  mkdirSync(join(served.settings.stateDir, "tickets"), { recursive: true });
  writeFileSync(flakesPath(served.settings.stateDir), "{ not a list");
  const [status, view] = await served.api("GET", "/api/flakes", {}) as [number, any];
  assert.deepEqual([status, view.tests, /is not JSON/.test(view.unreadable)], [200, [], true]);
});

test("A11-257: /api/interventions refuses a fix with no `what`, and counts nothing", async () => {
  const served = board();
  await assert.rejects(served.api("POST", "/api/interventions", {}), /say what was fixed by hand/);
  await assert.rejects(served.api("POST", "/api/interventions", { what: "   " }), /say what was fixed by hand/);
  await assert.rejects(served.api("POST", "/api/interventions", { what: "x", key: 7 }), /key must be a ticket key/);
  assert.equal(served.store.get().interventions, undefined);
});

test("approve queues a finished run's draft pull requests again as a review run", async () => {
  const served = board();
  const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };
  await queueFinished(served, { kind: "draft-pr", prs: [pr] });
  await served.api("POST", "/api/queue/NBF-1/approve", {});
  const [entry] = served.store.get().entries;
  assert.deepEqual([entry.phase, entry.review], ["queued", [pr]]);
  assert.ok(served.ticks.includes("tick"), "approving wakes the pool");
});

test("Respond to review queues a review round of a run whose pull requests are ready, through the board", async () => {
  const served = board();
  await queueFinished(served, { kind: "reviewed", prs: [READY_PR] });
  await served.api("POST", "/api/queue/NBF-1/respond", {});
  const [entry] = served.store.get().entries;
  assert.deepEqual([entry.phase, entry.review, entry.asked], ["queued", [READY_PR], true]);
  assert.ok(served.ticks.includes("tick"), "responding wakes the pool");
});

test("A11-154: Respond to review goes through the pool: a run that ended needs-human with a pull request open gets its round, and a press that cannot act answers why", async () => {
  const served = board();
  await queueFinished(served, { kind: "needs-human", reason: "which colour?" });
  const before = served.ticks.length;
  const press = () => served.api("POST", "/api/queue/NBF-1/respond", {});
  await assert.rejects(press(), /NBF-1 has no pull request open, so there is no feedback to answer/, "the refusal reaches the response");
  assert.deepEqual(served.ticks.slice(before), ["respond NBF-1"], "the pool was asked, and nothing was woken for a refusal");
  assert.equal(served.store.get().entries[0].phase, "finished");
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((e) => ({ ...e, review: [READY_PR], pullStates: { [READY_PR.url]: "open" } })) });
  await press();
  const [entry] = served.store.get().entries;
  assert.deepEqual([entry.phase, entry.review, entry.asked], ["queued", [READY_PR], true]);
  assert.ok(served.ticks.includes("tick"), "responding wakes the pool");
  await assert.rejects(press(), /a round is already queued for NBF-1/, "a second press says a round is queued");
});

// A11-125: Start anyway, through the board, passes a queued run's overlap, records it, logs it and wakes the pool; a refusal is named.
test("A11-125: Start anyway, through the board, records the overlap it passes and wakes the pool, and refuses a run that overlaps nothing", async () => {
  const served = board();
  const holder = { ticket: { key: "NBF-1", title: "t", url: "" }, repos: [], model: "opus", effort: "high", queuedAt: 1, phase: "running", paths: ["nbl-ui-netbox:src/pool.ts"] };
  const waiting = { ...holder, ticket: { key: "NBF-2", title: "t", url: "" }, phase: "queued", paths: ["nbl-ui-netbox:src/"] };
  const free = { ...holder, ticket: { key: "NBF-3", title: "t", url: "" }, phase: "queued", paths: ["nbl-ui-netbox:docs/"] };
  served.store.set({ ...served.store.get(), entries: [holder, waiting, free] as never });
  await assert.rejects(served.api("POST", "/api/queue/NBF-3/start-anyway", {}), /nothing overlaps NBF-3 now, so there is no overlap to start past/);
  assert.equal(served.ticks.length, 0, "a refusal wakes nothing");
  await served.api("POST", "/api/queue/NBF-2/start-anyway", {});
  const [, passed] = served.store.get().entries;
  assert.deepEqual([passed.overlapOverride?.holder, passed.overlapOverride?.path], ["NBF-1", "src/"], "the overlap it passed is recorded on the run");
  assert.ok(served.ticks.includes("tick"), "starting anyway wakes the pool");
});

test("Publish queues one publish run for the ticked runs Ready to merge on a machine that publishes, and is refused on one that does not", async () => {
  const run = "Post {prs}, then write {dir}/published.json";
  for (const [publish, expected] of [[{ run }, true], [undefined, false]] as const) {
    const served = board(4747, publish ? { publish } : {});
    const [, config] = await served.api("GET", "/api/config", {}) as [number, { publish: boolean }];
    assert.equal(config.publish, expected);
    const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };
    await queueFinished(served, { kind: "reviewed", prs: [pr] });
    if (!expected) {
      await assert.rejects(served.api("POST", "/api/publish", { keys: ["NBF-1"] }), /names no tickets.publish/);
      continue;
    }
    await served.api("POST", "/api/publish", { keys: ["NBF-1"] });
    assert.deepEqual([served.store.get().publish?.keys, served.store.get().publish?.prs], [["NBF-1"], [pr]]);
    assert.ok(served.ticks.includes("tick"), "publishing wakes the pool");
    await assert.rejects(served.api("POST", "/api/publish", { keys: ["NBF-1"] }), /a publish run is under way/);
  }
});

// A11-84: THE INSTANCE CHECKS THE ROUTING WRAPPER AT START-UP IN A CHILD PROCESS, LOUDLY, AND STARTS ANYWAY. The child runs the host module's check, which these
// tests stub: what the check finds and re-renders is the host module's, tested in `packaging/gh-wrapper-guard.test.ts`.

/*
 * New-ticket requests (A11-94): the routes queue a run of the writer, and only the approve route creates a ticket, in the tracker, with the person's approval.
 */

/*
 * Queue after writing (A11-420): a request that asks "Queue them" is stamped with the queue defaults, and its run queues its tickets through the board's own checks as it ends.
 */

// ---- A11-163: the Settings page's Plugins section

