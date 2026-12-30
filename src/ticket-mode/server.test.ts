import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { present } from "../lib/present.ts";
import { DEPENDENCY_PULL_AUTHOR } from "../plugins/contracts/code-host.ts";
import type { TicketSource } from "../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../plugins/contracts/tracker-records.types.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../plugins/fakes/tracker.ts";
import { markWriterRunning, markWriterStarting, queueWriter, writerFailed } from "./queue-store/queue.ts";
import type { QueueView } from "./queue-view/queue-view.ts";
import type { WritersView } from "./read-routes.ts";
import type { TicketView } from "./read-routes.types.ts";
import type { ConfigView } from "./read-routes/page-reads.ts";
import { STOPPED_BEFORE_QUEUEING } from "./server.ts";
import type { FiledTicket, PlacedRun, SentQueueWriters, SentWriters } from "./server.types.ts";
import { board, inProgress, KEY, planningBoard, ticket, trackerClaimedBy } from "./server/board-fixture.ts";
import type { QueueChildrenView } from "./server/queue-requests.types.ts";
import type { ChoiceView } from "./server/saved-choice.types.ts";
import { dependencyUpdatesOf } from "./server/serving/queue-sweeps.ts";

test("A11-129: /api/terminal-run says whether a worker link's terminal is a run's now, a run that has ended, or none the board holds", async () => {
  const served = board({ port: 4747, ticketSettings: WRITER });
  served.store.set(queueWriter(served.store.get(), { id: "w1", request: "Show the requests", mode: "grill", placement: "auto", form: {} }, 1));
  const starting = markWriterStarting(served.store.get(), "w1", 2);
  served.store.set(markWriterRunning(starting, "w1", { workspace: "w1", pane: "w1:p1" }));
  const link = "http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal";
  assert.deepEqual(await served.api("POST", "/api/terminal-run", { body: { link } }), [200, { state: "live" }], "a waiting or working run's terminal is live");
  served.store.set(writerFailed(served.store.get(), "w1", { failure: "its agent exited: its herdr workspace is gone", now: 3 }));
  assert.deepEqual(await served.api("POST", "/api/terminal-run", { body: { link } }), [200, { state: "ended", outcome: "failed", run: "w1", kind: "writer", reason: "its agent exited: its herdr workspace is gone" }]);
  assert.deepEqual(await served.api("POST", "/api/terminal-run", { body: { link: "http://127.0.0.1:7318/?ws=w9&pane=w9%3Ap1&view=terminal" } }), [200, { state: "unknown" }], "a terminal no run holds");
  assert.deepEqual(await served.api("POST", "/api/terminal-run", { body: {} }), [200, { state: "unknown" }], "a request that names no link holds none");
  const unset = board();
  assert.deepEqual(await unset.api("POST", "/api/terminal-run", { body: { link } }), [200, { state: "unknown" }], "a board with no terminal names none");
});

const WRITER = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." }, terminal: "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal" };

/** The writer's board, on a tracker that holds the tickets its runs file. */
function writerBoard() {
  return board({ port: 4747, ticketSettings: WRITER, extra: {}, tracker: creating() });
}

/** A tracker that answers reads: it holds NBF-1, A11-12 and the tickets a run files. */
function creating(): TicketSource {
  return {
    assigned: async () => [ticket("NBF-1")],
    read: async (key) => (key === "NBF-1" || key === "A11-12" || key.startsWith("NBF-10") ? { ...ticket(key), team: key.split("-", 1)[0] } as Ticket : null),
    download: async () => [],
  };
}

/**
 * The writer run `w7`, as the pool leaves it once its agent has filed the tickets its outcome names: finished, with each ticket shown.
 * @param b the board the run is on
 * @param tickets the tickets the run filed, each with its key, its address and whether the Pick view lists it
 */
function filedBy(b: ReturnType<typeof board>, tickets: readonly FiledTicket[]) {
  b.store.set({ ...b.store.get(), writers: present(b.store.get().writers, "the writer runs in the board store").map((run) => ({ ...run, phase: "finished" as const, finishedAt: 4, tickets })) });
}

test("a new-ticket request is queued as a run of the writer and shown with its status, and is refused by name when it cannot be", async () => {
  const tracker = creating();
  const served = board({ port: 4747, ticketSettings: WRITER, extra: {}, tracker });
  const [status, writers] = await served.api("POST", "/api/writer", { body: { request: "Show requests a person made", repo: "nbl-ui-netbox", priority: "high" } }) as [number, WritersView];
  assert.equal(status, 200);
  assert.deepEqual(writers.runs.map((r) => [r.request, r.mode, r.status, r.form]), [["Show requests a person made", "quick", "queued", { repo: "nbl-ui-netbox", priority: "high" }]]);
  assert.deepEqual(served.ticks, ["tick"], "the pool is woken to start it");
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "" } }), /a request is 1 to 8000 characters/);
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "x".repeat(8001) } }), /a request is 1 to 8000 characters/);
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", repo: "elsewhere" } }), /repo must be one of nbl-ui-netbox, platform-monorepo, not elsewhere/);
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", priority: "hi" } }), /priority must be one of urgent, high, medium, low, none, not hi/);
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", parent: "NBF-404" } }), /no ticket NBF-404/);
  const [graceful] = await served.api("POST", "/api/writer", { body: { request: "a", mode: "grill" } }) as [number, unknown];
  assert.equal(graceful, 200, "grill is allowed with a terminal to open in");
});

/**
 * The placement and form of the one run a body queued, as `/api/writer` shows them.
 * @param body the fields the request is sent with, besides its text
 */
async function placedBy(body: Record<string, unknown>): Promise<PlacedRun> {
  const served = board({ port: 4747, ticketSettings: WRITER, extra: {}, tracker: creating() });
  const [status, writers] = await served.api("POST", "/api/writer", { body: { request: "Show requests", ...body } }) as [number, WritersView];
  assert.equal(status, 200);
  const [run] = writers.runs;
  return { placement: run.placement, form: run.form, mode: run.mode };
}

test("A11-199: an auto request queues a run that places nothing, and a manual one queues the choices as given", async () => {
  assert.deepEqual(await placedBy({ placement: "auto" }), { placement: "auto", form: {}, mode: "quick" });
  assert.deepEqual(await placedBy({ placement: "manual", project: "Board", repo: "nbl-ui-netbox", goal: "Speed", priority: "none", parent: "NBF-1" }),
    { placement: "manual", form: { project: "Board", repo: "nbl-ui-netbox", goal: "Speed", priority: "none", parent: "NBF-1" }, mode: "quick" }, "'No priority' is a choice");
  assert.deepEqual(await placedBy({ placement: "manual", priority: "low", project: "" }), { placement: "manual", form: { priority: "low" }, mode: "quick" },
    "an empty field is not set, and the writer chooses it");
  assert.deepEqual(await placedBy({ placement: "manual" }), { placement: "manual", form: {}, mode: "quick" }, "manual with every choice unset is allowed");
});

test("A11-199: a body that names no placement is read as its choices imply, so a caller from before placement behaves as it did", async () => {
  const bare = await placedBy({});
  assert.equal(bare.placement, "auto");
  assert.deepEqual(await placedBy({ repo: "nbl-ui-netbox", priority: "high" }), { placement: "manual", form: { repo: "nbl-ui-netbox", priority: "high" }, mode: "quick" });
  const none = await placedBy({ priority: "none" });
  assert.equal(none.placement, "manual", "ui.html always sends a priority, even 'No priority', and that is a choice");
});

test("A11-199: a choice that is only spaces is not set, so an auto request naming one is not refused for it and a manual one leaves it to the writer", async () => {
  assert.deepEqual(await placedBy({ placement: "auto", project: " ".repeat(3), goal: " " }), { placement: "auto", form: {}, mode: "quick" });
  assert.deepEqual(await placedBy({ placement: "manual", project: "  ", priority: "low" }), { placement: "manual", form: { priority: "low" }, mode: "quick" });
  const goal = await placedBy({ goal: "  " });
  assert.equal(goal.placement, "auto", "and with no placement it implies none");
});

test("A11-199: a placement that is not auto or manual is refused, and so is an auto request that names a choice", async () => {
  const served = board({ port: 4747, ticketSettings: WRITER, extra: {}, tracker: creating() });
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", placement: "random" } }), /placement must be "auto" or "manual"/);
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", placement: "Auto" } }), /placement must be "auto" or "manual"/);
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", placement: null } }), /placement must be "auto" or "manual"/);
  for (const choice of [{ project: "Board" }, { repo: "nbl-ui-netbox" }, { goal: "Speed" }, { priority: "none" }, { parent: "NBF-1" }]) {
    await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", placement: "auto", ...choice } }),
      /auto placement names no project, repository, goal, priority or parent: send placement manual to name them/, JSON.stringify(choice));
  }
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", placement: "manual", repo: "elsewhere" } }), /repo must be one of nbl-ui-netbox, platform-monorepo, not elsewhere/, "manual checks each choice");
  await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", placement: "manual", parent: "NBF-404" } }), /no ticket NBF-404/);
  assert.deepEqual(served.store.get().writers ?? [], [], "a refused request queues nothing");
  assert.deepEqual(served.ticks, [], "and wakes nothing");
});

const vague = () => createFakeTracker([{ ...ticket("NBF-1"), description: "Make the board nicer." }]);

test("A11-443: POST /api/readiness scores the page's listed tickets through the board, once per description, and /api/config says whether the page asks; off, the model is never asked", async () => {
  const asked: string[] = [];
  const askReadiness = async (prompt: string) => { asked.push(prompt); return { status: 0, stdout: JSON.stringify({ result: '{"score": 15, "reasons": ["No acceptance criteria."]}' }), stderr: "" }; };
  const on = board({ port: 4747, ticketSettings: { readiness: true }, extra: { askReadiness }, tracker: vague() });
  await on.api("GET", "/api/tickets", { body: {} });
  const [, config] = await on.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(config.readiness, true);
  assert.deepEqual(await on.api("POST", "/api/readiness", { body: { keys: ["NBF-1"] } }), [200, { on: true, scores: { "NBF-1": { state: "pending" } } }]);
  await on.readiness.idle();
  assert.deepEqual(await on.api("POST", "/api/readiness", { body: { keys: ["NBF-1"] } }), [200, { on: true, scores: { "NBF-1": { state: "scored", score: 15, reasons: ["No acceptance criteria."], low: true } } }]);
  assert.equal(asked.length, 1);
  const off = board({ port: 4747, ticketSettings: {}, extra: { askReadiness }, tracker: vague() });
  await off.api("GET", "/api/tickets", { body: {} });
  assert.equal(((await off.api("GET", "/api/config", { body: {} })) as [number, ConfigView])[1].readiness, false);
  assert.deepEqual(await off.api("POST", "/api/readiness", { body: { keys: ["NBF-1"] } }), [200, { on: false, scores: {} }]);
  assert.equal(asked.length, 1);
});

test("grill is refused without a terminal, and a machine with no writer writes no tickets", async () => {
  const tracker = creating();
  const plain = board({ port: 4747, ticketSettings: { writer: WRITER.writer }, extra: {}, tracker });
  await assert.rejects(plain.api("POST", "/api/writer", { body: { request: "a", mode: "grill" } }), /grill needs tickets.terminal/);
  const none = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  await assert.rejects(none.api("POST", "/api/writer", { body: { request: "a" } }), /this machine names no tickets.writer, so it writes no tickets/);
  const [, config] = await none.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(config.writer, false, "the board hides New ticket");
  const [, configured] = await board({ port: 4747, ticketSettings: WRITER, extra: {}, tracker }).api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual([configured.writer, configured.writerGrill, configured.repos], [true, true, ["nbl-ui-netbox", "platform-monorepo"]]);
  assert.ok(configured.priorities.includes("urgent"));
});

test("the settings save the ticket writer's model and effort apart from the others, and an empty value clears each", async () => {
  const served = board({ port: 4747, ticketSettings: WRITER });
  const [, saved] = await served.api("POST", "/api/choice", { body: { writerModel: "sonnet", writerEffort: "max" } }) as [number, ChoiceView];
  assert.deepEqual(saved.choice, { model: "opus", effort: "high", planModel: "opus", planEffort: "high", writerModel: "sonnet", writerEffort: "max" });
  const [, cleared] = await served.api("POST", "/api/choice", { body: { writerEffort: "" } }) as [number, ChoiceView];
  assert.deepEqual(cleared.choice, { model: "opus", effort: "high", planModel: "opus", planEffort: "high", writerModel: "sonnet" }, "an empty effort clears the writer's effort alone");
  const choiceFile = JSON.parse(readFileSync(join(served.dir, "choice.json"), "utf8"));
  assert.equal("writerEffort" in choiceFile, false, "and the file names no value for it");
  await assert.rejects(served.api("POST", "/api/choice", { body: { writerModel: "gpt" } }), /model must be one of/);
  await assert.rejects(served.api("POST", "/api/choice", { body: { writerEffort: "huge" } }), /effort must be one of/);
  assert.deepEqual(served.ticks, [], "a setting for new runs wakes nothing");
  writeFileSync(join(served.dir, "choice.json"), JSON.stringify({ writerModel: "gpt-9", writerEffort: "max" }));
  const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual(config.choice, { model: "opus", effort: "high", planModel: "opus", planEffort: "high", writerEffort: "max" }, "a saved writer model the board no longer offers reads as not chosen");
});

test("a new-ticket request is stamped with the writer's model and effort in force: the host file's, then the one chosen, then the host file's once cleared", async () => {
  const tracker = creating();
  let tick = 0;
  const served = board({ port: 4747, ticketSettings: { ...WRITER, writer: { run: WRITER.writer.run, model: "sonnet", effort: "medium" } }, extra: { now: () => (tick += 1) }, tracker });
  const requestRun = async (request: string) => {
    const [, writers] = await served.api("POST", "/api/writer", { body: { request } }) as [number, WritersView];
    return present(writers.runs.at(-1), "the run just queued");
  };
  const host = await requestRun("Show requests");
  assert.deepEqual([host.model, host.effort], ["sonnet", "medium"], "with no choice, the host file's");
  await served.api("POST", "/api/choice", { body: { writerModel: "opus", writerEffort: "max" } });
  const chosen = await requestRun("Show more requests");
  assert.deepEqual([chosen.model, chosen.effort], ["opus", "max"], "the choice in force for the next request");
  await served.api("POST", "/api/choice", { body: { writerModel: "", writerEffort: "" } });
  await requestRun("Show the last requests");
  assert.deepEqual(served.store.get().writers?.map((run) => [run.model, run.effort]), [["sonnet", "medium"], ["opus", "max"], ["sonnet", "medium"]], "each request keeps the choice it was queued with");
});

test("A11-420: a request is stamped with the saved queue defaults only when it asks to queue its tickets, and a Settings change reaches the next request alone", async () => {
  let tick = 0;
  const served = board({ port: 4747, ticketSettings: WRITER, extra: { now: () => (tick += 1) }, tracker: creating() });
  await served.api("POST", "/api/choice", { body: { model: "sonnet", effort: "high", planModel: "opus", planEffort: "max", writerModel: "haiku", writerEffort: "low" } });
  await served.api("POST", "/api/writer", { body: { request: "Queue these", after: "queue" } });
  await served.api("POST", "/api/choice", { body: { model: "opus", effort: "max" } });
  await served.api("POST", "/api/writer", { body: { request: "Queue these too", after: "queue" } });
  await served.api("POST", "/api/writer", { body: { request: "Keep these", after: "backlog" } });
  served.store.set({ ...served.store.get(), writers: present(served.store.get().writers, "the writer runs in the served store").map((run, at) => (at === 0 ? { ...run, phase: "finished" as const, finishedAt: 4 } : run)) });
  const [, view] = await served.api("POST", "/api/writer", { body: { request: "Keep these too" } }) as [number, WritersView];
  assert.deepEqual(served.store.get().writers?.map((run) => run.queueAfter ?? null), [{ model: "sonnet", effort: "high", plan: true }, { model: "opus", effort: "max", plan: true }, null, null],
    "the queue's model and effort, not the planner's or the writer's, read when each request was made; backlog, or no choice, stamps nothing");
  assert.deepEqual(view.runs[0].queueAfter, { model: "sonnet", effort: "high", plan: true }, "the page is shown what each run will queue on");
});

test("A11-420: an after that is not backlog or queue is refused with a sentence naming both, and no run is queued", async () => {
  const served = writerBoard();
  for (const after of ["later", "Queue", null, true]) {
    await assert.rejects(served.api("POST", "/api/writer", { body: { request: "a", after } }), new RegExp(`after must be "backlog" or "queue", not ${JSON.stringify(after)}$`), String(after));
  }
  assert.deepEqual(served.store.get().writers ?? [], [], "a refused request queues nothing");
  assert.deepEqual(served.ticks, [], "and wakes nothing");
});

test("A11-420: a run's tickets are queued in the order given, on the choice it was stamped with and planned first, through the checks POST /api/queue makes", async () => {
  const served = planningBoard();
  await served.api("POST", "/api/choice", { body: { planModel: "opus", planEffort: "max" } });
  const known = [{ ...ticket("NBF-1"), uploads: ["NBF-1-0001-plan-x.md"] }, ticket("NBF-2")];
  for (const listed of known) served.known.tickets.set(listed.key, listed);
  assert.deepEqual(await served.queueWritten(["NBF-2", "NBF-1"], { model: "sonnet", effort: "high", plan: true }, () => true), { queued: 2 });
  assert.deepEqual(served.store.get().entries.map((entry) => [entry.ticket.key, entry.model, entry.effort, entry.plan ?? null]),
    [["NBF-2", "sonnet", "high", { model: "opus", effort: "max" }], ["NBF-1", "sonnet", "high", null]], "the order the run made them, each without a plan planned first");
});

test("A11-420: a request stopped while its tickets are read queues none: the stop is asked after the tracker's reads, just before the add", async () => {
  const asked: string[] = [];
  const tracker = createFakeTracker([ticket("NBF-1"), ticket("NBF-2")]);
  const reading = { ...tracker, read: async (key: string) => { asked.push(`read ${key}`); return tracker.read(key); } };
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: reading });
  const stopped = await served.queueWritten(["NBF-1", "NBF-2"], { model: "sonnet", effort: "high", plan: false }, () => { asked.push("still wanted?"); return false; });
  assert.deepEqual(stopped, { refused: STOPPED_BEFORE_QUEUEING });
  assert.deepEqual(asked, ["read NBF-1", "read NBF-2", "still wanted?"], "asked once both tickets are read, before anything is added");
  assert.deepEqual(served.store.get().entries, [], "nothing is queued");
  assert.deepEqual(await served.queueWritten(["NBF-1", "NBF-2"], { model: "sonnet", effort: "high", plan: false }, () => true), { queued: 2 }, "POSITIVE CONTROL: a run still running queues them");
});

test("A11-420: a run's queueing is refused with the queue's own sentence when another instance holds a ticket, and nothing is queued; a parent it filed is queued as its sub-issues", async () => {
  const taken = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: trackerClaimedBy(["NBF-1"], [inProgress("NBF-1"), ticket("NBF-2")]) });
  assert.deepEqual(await taken.queueWritten(["NBF-2", "NBF-1"], { model: "sonnet", effort: "high", plan: true }, () => true),
    { refused: "NBF-1 is In Progress in the tracker and desk.99999999 claimed it, so another instance holds it" }, "refuseTaken's sentence, as /api/queue answers it");
  assert.deepEqual(taken.store.get().entries, [], "not even the ticket that is free");
  const parent = board({ port: 4747, ticketSettings: {}, extra: {}, tracker: createFakeTracker([{ ...ticket("A11-24"), children: ["A11-25"] }, ticket("A11-25"), ticket("A11-30")]) });
  const queued = await parent.queueWritten(["A11-24", "A11-25", "A11-30"], { model: "sonnet", effort: "high", plan: false }, () => true);
  assert.deepEqual(queued, { queued: 2 }, "an epic a writer run filed, with its sub-issue, queues the sub-issue once and not the epic (A11-429)");
  assert.deepEqual(parent.store.get().entries.map((entry) => entry.ticket.key), ["A11-25", "A11-30"]);
  await assert.rejects(parent.queueWritten(["NBF-404"], { model: "sonnet", effort: "high", plan: false }, () => true), /no ticket NBF-404/, "a ticket that cannot be read throws, as the route's read does");
});

test("/api/config gives the ticket writer's host default, which is null on a machine that names no writer", async () => {
  const [, configured] = await board({ port: 4747, ticketSettings: { ...WRITER, writer: { run: WRITER.writer.run, model: "sonnet", effort: "medium" } } }).api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.deepEqual(configured.writerDefault, { model: "sonnet", effort: "medium" });
  const [, none] = await board({ port: 4747 }).api("GET", "/api/config", { body: {} }) as [number, ConfigView];
  assert.equal(none.writerDefault, null);
  assert.equal(none.choice.writerModel, undefined, "nothing chosen: the choice names no writer model");
});

test("the run files its own tickets, so there is no approve or discard route: a ticket's path is not a route, and a request's stop and dismiss are as before", async () => {
  const served = writerBoard();
  await served.api("POST", "/api/writer", { body: { request: "Show requests" } });
  const [approve] = await served.api("POST", "/api/writer/w7/drafts/d1/approve", { body: { draft: {} } });
  const [discard] = await served.api("POST", "/api/writer/w7/drafts/d1/discard", { body: {} });
  assert.deepEqual([approve, discard], [404, 404], "POSITIVE CONTROL: the review's routes are gone");
  await served.api("POST", "/api/writer/w7/stop", { body: {} });
  await assert.rejects(served.api("POST", "/api/writer/w7/dismiss", { body: {} }), /stop the new-ticket request before you dismiss it/, "a run still under way is not dismissed");
});

test("POST /api/writer/dismiss-finished clears every finished request in one write, answers with the requests left, and leaves one still under way", async () => {
  const served = writerBoard();
  await served.api("POST", "/api/writer", { body: { request: "First" } });
  await served.api("POST", "/api/writer", { body: { request: "Second" } });
  served.store.set({ ...served.store.get(), writers: present(served.store.get().writers, "the writer runs in the served store").map((run, at) => (at === 0 ? { ...run, id: "wdone", phase: "finished" as const, finishedAt: 4, tickets: [] } : run)) });
  const [status, left] = await served.api("POST", "/api/writer/dismiss-finished", { body: {} }) as [number, WritersView];
  assert.equal(status, 200);
  assert.equal(left.runs.length, 1, "the answer is the writers view after the clear");
  assert.deepEqual(served.store.get().writers?.map((run) => run.phase), ["queued"], "the finished one is gone from the persisted queue, the queued one stays");
  const [, again] = await served.api("POST", "/api/writer/dismiss-finished", { body: {} }) as [number, WritersView];
  await served.api("POST", "/api/writer", { body: { request: "Third" } });
  served.store.set({ ...served.store.get(), writers: present(served.store.get().writers, "the writer runs in the served store").map((run, at) => ({ ...run, id: `wf${at}`, phase: "finished" as const, finishedAt: 5, tickets: [] })) });
  const [, named] = await served.api("POST", "/api/writer/dismiss-finished", { body: { ids: ["wf0"] } }) as [number, WritersView];
  assert.deepEqual(named.runs.map((run) => run.id), ["wf1"], "a body naming ids clears those finished runs only, so one the page was not shown stays");
  assert.equal(again.runs.length, 1, "clearing with nothing finished is no error and changes nothing");
  const before = served.store.get().writers?.length;
  for (const ids of [7, "wf1", { 0: "wf1" }, [1], ["wf1", 2], null]) {
    await assert.rejects(served.api("POST", "/api/writer/dismiss-finished", { body: { ids } }), /ids must be a list of new-ticket request ids/, `ids ${JSON.stringify(ids)} is refused, not read as none named`);
  }
  assert.equal(served.store.get().writers?.length, before, "a refused body clears nothing");
});

test("a run's filed tickets show on the run as links, with their key and address, and the page's view holds no draft to review", async () => {
  const served = writerBoard();
  await served.api("POST", "/api/writer", { body: { request: "Show requests" } });
  const [, filing] = await served.api("GET", "/api/writer", { body: {} }) as [number, WritersView];
  assert.deepEqual(filing.runs[0].tickets, [], "no ticket while the run is filing");
  assert.equal("drafts" in filing.runs[0], false, "the page is not sent drafts to review");
  filedBy(served, [{ key: "NBF-101", url: "https://linear.app/x/NBF-101", inPick: true }]);
  const [, after] = await served.api("GET", "/api/writer", { body: {} }) as [number, WritersView];
  assert.deepEqual([after.runs[0].status, after.runs[0].tickets], ["done", [{ key: "NBF-101", url: "https://linear.app/x/NBF-101", inPick: true }]]);
  filedBy(served, [{ key: "NBF-102", url: null, inPick: false }]);
  const [, unaddressed] = await served.api("GET", "/api/writer", { body: {} }) as [number, WritersView];
  assert.deepEqual(unaddressed.runs[0].tickets, [{ key: "NBF-102", url: null, inPick: false }], "a ticket the tracker has no address for is shown by its key");
});

test("stopping a run keeps what it wrote, and a request whose run is not known is refused by name", async () => {
  const served = board({ port: 4747, ticketSettings: WRITER, extra: {}, tracker: creating() });
  await served.api("POST", "/api/writer", { body: { request: "Show requests" } });
  const [, stopped] = await served.api("POST", "/api/writer/w7/stop", { body: {} }) as [number, WritersView];
  assert.deepEqual(served.ticks.filter((t) => t.startsWith("stop-writer")), ["stop-writer w7"], "the pool stops the run");
  assert.equal(stopped.runs.length, 1);
  await assert.rejects(served.api("POST", "/api/writer/nope/stop", { body: {} }), /no new-ticket request nope/);
});

/** A ticket the tracker holds with an open decision in its Acceptance: it is queued like any other, and its planner settles it (A11-257, which replaced A11-134's hold). */
const DECIDING = { ...ticket("A11-50"), description: "## Acceptance\n\n- Decide whether the list sorts.\n" } as Ticket;

test("A11-257: the page is sent no needsDecision for a ticket with an open decision, and the queue takes the ticket", async () => {
  const tracker: TicketSource = createFakeTracker([DECIDING, ticket("NBF-2")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  const [, tickets] = await served.api("GET", "/api/tickets", { body: {} }) as [number, TicketView[]];
  assert.equal(tickets[0].needsDecision, undefined);
  const [status, queue] = await served.api("POST", "/api/queue", { body: { keys: ["A11-50"], model: "opus", effort: "high" } }) as [number, QueueView];
  assert.equal(status, 200);
  assert.deepEqual(queue.entries.map((entry) => entry.ticket.key), ["A11-50"], "a ticket with an open decision is queued, not refused");
});

test("A11-257: Queue its children takes a sub-issue with an open decision with the rest", async () => {
  const sub = { ...ticket("A11-51"), description: "" } as Ticket;
  const tracker: TicketSource = {
    assigned: async () => [DECIDING],
    read: async (key) => {
      if (key === "A11-24") return { ...ticket(key), children: ["A11-50", "A11-51"] };
      if (key === "A11-50") return DECIDING;
      return key === "A11-51" ? sub : null;
    },
    download: async () => [],
  };
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  await served.api("GET", "/api/tickets", { body: {} });
  const [, answer] = await served.api("POST", "/api/queue-children", { body: { key: "A11-24", model: "opus", effort: "high" } }) as [number, QueueChildrenView];
  assert.deepEqual([...answer.keys].toSorted(compareCodeUnits), ["A11-50", "A11-51"]);
  assert.doesNotMatch(String(answer.note), /open decision/);
});

test("A11-257: Grill, a person's own choice, still takes a ticket with an open decision: it queues a grill run on it that files nothing and keeps the text it started from, and is refused without a terminal or a settled ticket", async () => {
  const tracker: TicketSource = createFakeTracker([DECIDING, ticket("NBF-1")]);
  const served = board({ port: 4747, ticketSettings: WRITER, extra: {}, tracker });
  const [status, writers] = await served.api("POST", "/api/grill-ticket", { body: { key: "A11-50" } }) as [number, SentWriters];
  assert.equal(status, 200);
  assert.deepEqual(writers.runs.map((r) => [r.request, r.mode, r.status, r.ticket]), [["Grill A11-50", "grill", "queued", "A11-50"]]);
  assert.equal(writers.runs[0].startedFrom, undefined, "the text it started from is kept on the board, not sent to the page");
  assert.deepEqual([writers.runs[0].placement, writers.runs[0].form], ["auto", {}], "A11-199: a Grill on a ticket places nothing");
  const [, view] = await served.api("GET", "/api/queue", { body: {} }) as [number, SentQueueWriters];
  assert.equal(view.writers[0].startedFrom, undefined, "the queue the page reads holds no Grill run's ticket text either");
  assert.deepEqual(served.ticks, ["tick"], "the pool is woken to start it");
  await assert.rejects(served.api("POST", "/api/grill-ticket", { body: { key: "NBF-1" } }), /NBF-1 has no open decision and no screen behaviour to grill/);
  await assert.rejects(served.api("POST", "/api/grill-ticket", { body: { key: "A11-404" } }), /no ticket A11-404/);
  const plain = board({ port: 4747, ticketSettings: { writer: WRITER.writer }, extra: {}, tracker });
  await assert.rejects(plain.api("POST", "/api/grill-ticket", { body: { key: "A11-50" } }), /Grill needs a terminal: name tickets.terminal in the host file/);
});

test("A11-255: the board's dependency sweep asks the writer for a major, records it beside the queue, and queues the ticket the run made with the saved choice", async () => {
  const host = createFakeCodeHost();
  host.seedPull("o/r", 9, { body: "https://github.com/x/y/releases/tag/v2.0.0", dependency: { title: "deps: bump @x/y from 1.4.0 to 2.0.0", headRefName: "dependabot/npm_and_yarn/x/y-2.0.0", author: DEPENDENCY_PULL_AUTHOR } });
  const dependencies = { codeHost: host, repositories: () => ["o/r"] };
  const served = board({ port: 4747, ticketSettings: WRITER, extra: dependencies, tracker: creating() });
  served.store.set({ ...served.store.get(), paused: false });
  const tracker = creating();
  const epicInA11: TicketSource = { ...tracker, read: async (key) => (key === "A11-251" ? { ...ticket(key), team: "A11" } as Ticket : tracker.read(key)) };
  const sweep = dependencyUpdatesOf(served, { settings: { ...served.settings, dependencyEpic: "A11-251" }, source: epicInA11, key: KEY, queuePath: join(served.dir, "queue.json"), choicePath: join(served.dir, "choice.json"), now: () => 7, pool: served.pool, ...dependencies });
  await sweep();
  await sweep();
  const [, writing] = await served.api("GET", "/api/writer", { body: {} }) as [number, WritersView];
  assert.equal(writing.runs.length, 1, "one request, however often it is swept");
  assert.equal(writing.runs[0].team, "A11", "the request carries the epic's team (A11-267)");
  const dependencyTickets = JSON.parse(readFileSync(join(served.dir, "dependency-tickets.json"), "utf8"));
  assert.equal(dependencyTickets.tickets["o/r:@x/y@2"].state, "requested");
  served.store.set({ ...served.store.get(), writers: present(served.store.get().writers, "the writer runs in the served store").map((run) => ({ ...run, phase: "finished" as const, finishedAt: 4, tickets: [{ key: "NBF-101", url: null, inPick: true }] })) });
  await served.api("POST", "/api/choice", { body: { model: "sonnet", effort: "low" } });
  await sweep();
  const [, queue] = await served.api("GET", "/api/queue", { body: {} }) as [number, QueueView];
  assert.deepEqual(queue.entries.map((entry) => [entry.ticket.key, entry.model, entry.effort]), [["NBF-101", "sonnet", "low"]], "queued like one a person adds, on the saved choice");
});
