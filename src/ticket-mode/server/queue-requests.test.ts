/**
 * Tests of queueing tickets through the board: the queue's entries, the models and efforts they carry, planning a queue's tickets first, and the refusals of an unknown model, ticket or amend.
 */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { refusal } from "../board-routes/local-http.ts";
import { isFilledTicket } from "../filled-tickets/filled.ts";
import type { QueueView } from "../queue-view/queue-view.ts";
import type { QueueEntryView } from "../queue-view/queue-view.types.ts";
import type { ConfigView } from "../read-routes/page-reads.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { board, KEY, planningBoard, ticket } from "./board-fixture.ts";
import type { QueueRequestView, UnsentQueue } from "./queue-requests.types.ts";
import type { ChoiceView } from "./saved-choice.types.ts";

test("A11-219: /api/queue sends a run's worker, and its own read sends its planned steps, current step and event log, which the server's own queueing began", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", { body: {} });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  const plannedSteps = [{ n: 1, title: "Read the queue" }, { n: 2, title: "Record it" }];
  const worker = { instance: "agents", host: "agents-host" };
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, plannedSteps, currentStep: 2, worker })) });
  const [status, queue] = await served.api("GET", "/api/queue", { body: {} }) as [number, UnsentQueue];
  assert.equal(status, 200);
  assert.deepEqual([queue.entries[0].plannedSteps, queue.entries[0].currentStep, queue.entries[0].worker, queue.runLog], [undefined, undefined, worker, undefined], "the list sends the worker and leaves the rest to the run's own read (A11-270)");
  const [ownStatus, own] = await served.api("GET", "/api/queue/NBF-1", { body: {} }) as [number, QueueEntryView];
  assert.equal(ownStatus, 200);
  assert.deepEqual([own.entry.plannedSteps, own.entry.currentStep, own.entry.worker], [plannedSteps, 2, worker]);
  assert.deepEqual(own.runLog, [{ at: 7, kind: "queued", model: "sonnet", effort: "high", planFirst: false }]);
});

test("A11-543: queuing a ticket again on another model changes its record, keeps its place, and the answer reads what the record holds", async () => {
  const ticketBoard = board();
  await ticketBoard.api("GET", "/api/tickets", { body: {} });
  await ticketBoard.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "opus", effort: "medium" } });
  const batch = { ...ticketBoard.store.get().entries[0], batch: "b7-0" };
  ticketBoard.store.set({ ...ticketBoard.store.get(), entries: [batch] });
  const [status, answer] = await ticketBoard.api("POST", "/api/queue", { body: { keys: ["NBF-1", "NBF-2"], model: "sonnet", effort: "high" } }) as [number, QueueRequestView];
  assert.equal(status, 200);
  assert.deepEqual(answer.choices, [{ key: "NBF-1", outcome: "changed", model: "sonnet", effort: "high", from: { model: "opus", effort: "medium" } }, { key: "NBF-2", outcome: "queued", model: "sonnet", effort: "high" }]);
  const [one, two] = ticketBoard.store.get().entries;
  assert.deepEqual([one.ticket.key, one.model, one.effort, one.batch, two.model, two.effort], ["NBF-1", "sonnet", "high", "b7-0", "sonnet", "high"]);
  const [, own] = await ticketBoard.api("GET", "/api/queue/NBF-1", { body: {} }) as [number, QueueEntryView];
  const requeued = own.runLog.filter((event) => event.kind === "requeued");
  assert.deepEqual(requeued, [{ kind: "requeued", why: "choice", from: { model: "opus", effort: "medium" }, to: { model: "sonnet", effort: "high" }, at: 7 }]);
  const [, again] = await ticketBoard.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } }) as [number, QueueRequestView];
  assert.deepEqual(again.choices, [{ key: "NBF-1", outcome: "unchanged", model: "sonnet", effort: "high" }]);
});

test("A11-543: a queue request that says keepExisting leaves a ticket already queued on its own model, and answers that nothing changed", async () => {
  const ticketBoard = board();
  await ticketBoard.api("GET", "/api/tickets", { body: {} });
  await ticketBoard.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "opus", effort: "medium" } });
  const [, answer] = await ticketBoard.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high", keepExisting: true } }) as [number, QueueRequestView];
  assert.deepEqual(answer.choices, [{ key: "NBF-1", outcome: "unchanged", model: "opus", effort: "medium" }]);
  assert.deepEqual([ticketBoard.store.get().entries[0].model, ticketBoard.store.get().entries[0].effort], ["opus", "medium"]);
});

test("A11-543: the board's own queueing (a sweep, a writer run, queue-children) leaves a ticket already on the queue on its own model", async () => {
  const ticketBoard = board();
  await ticketBoard.api("GET", "/api/tickets", { body: {} });
  await ticketBoard.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "opus", effort: "medium" } });
  const choices = ticketBoard.queueTickets([ticket("NBF-1")], { model: "sonnet", effort: "high" }, { plan: false });
  assert.deepEqual([choices, ticketBoard.store.get().entries.map(({ model, effort }) => [model, effort]), ticketBoard.store.get().runLog?.["NBF-1"]?.length], [[], [["opus", "medium"]], 1]);
});

test("A11-543: a ticket queued again while it runs answers that the change applies from its next round", async () => {
  const ticketBoard = board();
  await ticketBoard.api("GET", "/api/tickets", { body: {} });
  await ticketBoard.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "opus", effort: "medium" } });
  ticketBoard.store.set({ ...ticketBoard.store.get(), entries: ticketBoard.store.get().entries.map((entry) => ({ ...entry, phase: "running" as const })) });
  const [, answer] = await ticketBoard.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } }) as [number, QueueRequestView];
  assert.deepEqual(answer.choices, [{ key: "NBF-1", outcome: "next-round", model: "sonnet", effort: "high", from: { model: "opus", effort: "medium" } }]);
  assert.deepEqual([ticketBoard.store.get().entries[0].phase, ticketBoard.store.get().entries[0].model], ["running", "sonnet"]);
});

testEach("HEY-632: a person's /api/queue takes over a ticket the board had filled, and the operator run's does not", [
  { name: "a person", by: undefined, takenOver: true },
  { name: "the operator run", by: "operator", takenOver: undefined },
], async ({ by, takenOver }) => {
  const ticketBoard = board();
  await ticketBoard.api("GET", "/api/tickets", { body: {} });
  ticketBoard.queueTickets([ticket("NBF-1")], { model: "sonnet", effort: "high" }, { plan: false, origin: { by: "board", reason: "idle-fill" } });
  assert.equal(isFilledTicket(ticketBoard.store.get(), "NBF-1"), true);
  const [, answer] = await ticketBoard.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high", ...(by !== undefined && { by }) } }) as [number, QueueRequestView];
  assert.deepEqual([answer.choices[0].takenOver, isFilledTicket(ticketBoard.store.get(), "NBF-1")], [takenOver, takenOver !== true]);
});

const child = (key: string, parent: string | null) => ({ ...ticket(key), parent });

test("/api/parents reads the parents of the person's tickets that are not the person's own, and leaves out one it cannot read", async () => {
  const directory = temporaryDirectory("ticket-server-parents-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: directory });
  const reads: string[] = [];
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
  const { api } = createBoard({ settings, source, codeHost: createFakeCodeHost(), key: KEY, queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool, now: () => 7 });
  await api("GET", "/api/tickets", { body: {} });
  const [status, parents] = await api("GET", "/api/parents", { body: {} }) as [number, Ticket[]];
  assert.equal(status, 200);
  assert.deepEqual(parents.map((p) => p.key), ["NBF-1917"]);
  assert.deepEqual(reads, ["NBF-1917", "NBF-404", "NBF-500"], "each missing parent once, and never NBF-1, which is the person's own");
});

test("a request to another host is refused, and so is a write from another origin", () => {
  assert.equal(refusal({ headers: { host: "127.0.0.1:4747" }, method: "GET" }, 4747), null);
  const noOrigin = { headers: { host: "localhost:4747" }, method: "POST", origin: undefined };
  assert.equal(refusal(noOrigin, 4747), null);
  assert.match(String(refusal({ headers: { host: "evil.example:4747" }, method: "GET" }, 4747)), /own host/, "a DNS-rebound name is refused");
  assert.match(String(refusal({ headers: { host: "127.0.0.1:4747", origin: "https://evil.example" }, method: "POST" }, 4747)), /another origin/);
  assert.equal(refusal({ headers: { host: "127.0.0.1:4747", origin: "http://127.0.0.1:4747" }, method: "POST" }, 4747), null);
});

test("queueing takes the tickets you selected with the model and effort sent, no repository until the worker chooses one, and wakes the pool", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", { body: {} });
  const [status, queue] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-2", "VE-9"], model: "opus", effort: "max" } }) as [number, QueueView];
  assert.equal(status, 200);
  assert.deepEqual(queue.entries.map((entry) => [entry.ticket.key, entry.repos, entry.model, entry.effort]), [
    ["NBF-2", [], "opus", "max"],
    ["VE-9", [], "opus", "max"],
  ], "VE-9 was not in the assigned list, so it was read by key");
  assert.ok(existsSync(join(served.dir, "queue.json")));
  assert.deepEqual(served.ticks, ["tick"]);
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual(config.choice, { model: "opus", effort: "high", planModel: "opus", planEffort: "high" }, "the settings decide new runs; queueing does not change them");
});

test("the settings save the part of the choice they name, keep the other part, refuse an unknown or empty change, and wake nothing", async () => {
  const served = board();
  const [, model] = await served.api("POST", "/api/choice", { body: { model: "sonnet" } }) as [number, ChoiceView];
  assert.deepEqual(model, { choice: { model: "sonnet", effort: "high", planModel: "opus", planEffort: "high" } });
  const [, effort] = await served.api("POST", "/api/choice", { body: { effort: "max" } }) as [number, ChoiceView];
  assert.deepEqual(effort, { choice: { model: "sonnet", effort: "max", planModel: "opus", planEffort: "high" } }, "a change to the effort keeps the model saved before it");
  await assert.rejects(served.api("POST", "/api/choice", { body: { model: "gpt" } }), /model must be one of/);
  await assert.rejects(served.api("POST", "/api/choice", { body: { effort: "huge" } }), /effort must be one of/);
  await assert.rejects(served.api("POST", "/api/choice", { body: {} }), /name a model or an effort/);
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual(config.choice, { model: "sonnet", effort: "max", planModel: "opus", planEffort: "high" });
  assert.deepEqual(served.ticks, [], "a setting for new runs wakes nothing");
});

test("a saved model or effort the board no longer offers falls back, so queueing with the settings is never refused", async () => {
  const served = board();
  writeFileSync(join(served.dir, "choice.json"), JSON.stringify({ model: "gpt-9", effort: "max", planModel: "sonnet", planEffort: "huge" }));
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual(config.choice, { model: "opus", effort: "max", planModel: "sonnet", planEffort: "high" });
});

test("planning has its own model and effort in the settings, opus at high until changed, and changing it leaves the run's alone", async () => {
  const served = board();
  const [, before] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual([before.choice.planModel, before.choice.planEffort], ["opus", "high"]);
  await served.api("POST", "/api/choice", { body: { model: "sonnet" } });
  const [, saved] = await served.api("POST", "/api/choice", { body: { planEffort: "max" } }) as [number, ChoiceView];
  assert.deepEqual(saved.choice, { model: "sonnet", effort: "high", planModel: "opus", planEffort: "max" });
  await assert.rejects(served.api("POST", "/api/choice", { body: { planModel: "gpt" } }), /model must be one of/);
});

test("queueing with plan first plans each ticket without a plan of its own, on the planning model and effort, and leaves the others to be worked", async () => {
  const served = planningBoard();
  await served.api("GET", "/api/tickets", { body: {} });
  await served.api("POST", "/api/choice", { body: { planModel: "opus", planEffort: "max" } });
  const [, queue] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1", "NBF-2"], model: "sonnet", effort: "high", plan: true } }) as [number, QueueView];
  assert.deepEqual(queue.entries.map((entry) => [entry.ticket.key, entry.model, entry.plan ?? null]), [["NBF-1", "sonnet", null], ["NBF-2", "sonnet", { model: "opus", effort: "max" }]]);
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(config.planner, true, "the page is told this board plans");
});

async function assertPlannedInBatches(run: string, batches: readonly (string | null)[]) {
  const served = planningBoard(async () => null, run);
  await served.api("GET", "/api/tickets", { body: {} });
  const [, queue] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1", "NBF-2", "NBF-3"], model: "sonnet", effort: "high", plan: true } }) as [number, QueueView];
  assert.deepEqual(queue.entries.slice(1).map((entry) => entry.batch ?? null), batches, run);
  assert.equal(queue.entries[0].batch, undefined, "a ticket with a plan of its own is in no batch");
}

test("the tickets one press of Queue plans first are one batch when the planner names {keys}, and each is planned alone when it names only {key}", async () => {
  for (const [run, batches] of [["plan {keys} into {dir}", ["b7-0", "b7-0"]], ["plan {key} into {dir}", [null, null]]] as const) await assertPlannedInBatches(run, batches);
});

test("queueing without plan first, or on a board that does not plan, plans nothing", async () => {
  const served = planningBoard();
  await served.api("GET", "/api/tickets", { body: {} });
  const [, queue] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-2"], model: "sonnet", effort: "high" } }) as [number, QueueView];
  assert.equal(queue.entries[0].plan, undefined);
  const plain = board();
  await plain.api("GET", "/api/tickets", { body: {} });
  const [, unplanned] = await plain.api("POST", "/api/queue", { body: { keys: ["NBF-2"], model: "opus", effort: "high", plan: true } }) as [number, QueueView];
  assert.equal(unplanned.entries[0].plan, undefined, "a machine with no planner plans nothing, whatever the page asks");
  const [, config] = await plain.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(config.planner, false);
  const noAttach = planningBoard(null);
  const [, told] = await noAttach.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(told.planner, false, "a tracker that cannot take a plan is not offered planning");
});

test("an unknown model or an unknown ticket is refused, and nothing is queued", async () => {
  const served = board();
  await assert.rejects(served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "gpt", effort: "high" } }), /model must be one of/);
  await assert.rejects(served.api("POST", "/api/queue", { body: { keys: ["NOPE-1"], model: "opus", effort: "high" } }), /no ticket NOPE-1/);
  assert.deepEqual(served.store.get().entries, []);
});

test("an amend is held to the rules queueing uses: an unknown model or effort is refused and the entry is unchanged", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", { body: {} });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "opus", effort: "high" } });
  const before = JSON.stringify(served.store.get());
  await assert.rejects(served.api("POST", "/api/queue/NBF-1/amend", { body: { model: "gpt" } }), /model must be one of/);
  await assert.rejects(served.api("POST", "/api/queue/NBF-1/amend", { body: { effort: "extreme" } }), /effort must be one of/);
  assert.equal(JSON.stringify(served.store.get()), before);
  await served.api("POST", "/api/queue/NBF-1/amend", { body: { model: "sonnet" } });
  assert.deepEqual(served.store.get().entries.map((entry) => [entry.model, entry.effort]), [["sonnet", "high"]]);
});

test("the board's queue starts paused, and Start and Pause go through the API", async () => {
  const served = board();
  const [, queue] = await served.api("GET", "/api/queue", { body: {} }) as [number, QueueView];
  assert.equal(queue.paused, true);
  await served.api("POST", "/api/paused", { body: { paused: false } });
  assert.equal(served.store.get().paused, false);
  assert.deepEqual(served.ticks, ["tick"], "starting wakes the pool");
  await assert.rejects(served.api("POST", "/api/paused", { body: { paused: "no" } }), /true or false/);
  await served.api("POST", "/api/paused", { body: { paused: true } });
  assert.equal(served.store.get().paused, true);
});

const REMOVED = { at: 1, who: "Ada" };

test("HEY-574: a person's Queue clears the record of the tickets they queued, and the operator's does not", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", { body: {} });
  served.store.set({ ...served.store.get(), removals: { "NBF-1": REMOVED, "NBF-2": REMOVED } });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high", by: "operator" } });
  assert.deepEqual(served.store.get().removals, { "NBF-1": REMOVED, "NBF-2": REMOVED });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  assert.deepEqual(served.store.get().removals, { "NBF-2": REMOVED });
});

test("HEY-574: queue-children clears the record of the sub-issues it queued", async () => {
  const tracker = createFakeTracker([{ ...ticket("NBF-1"), children: ["NBF-2"] }, ticket("NBF-2")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  served.store.set({ ...served.store.get(), removals: { "NBF-2": REMOVED, "NBF-3": REMOVED } });
  await served.api("POST", "/api/queue-children", { body: { key: "NBF-1", model: "sonnet", effort: "high" } });
  assert.deepEqual(served.store.get().removals, { "NBF-3": REMOVED });
});
