/**
 * Split out of `src/ticket-mode/server.test.ts` (part 3) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { STOPPED_BEFORE_QUEUEING, FEEDBACK_MS, startFeedbackSweeps } from "./server.ts";
import type { Ticket, TicketSource } from "./source.ts";
import { createFakeTracker } from "../plugins/fakes/tracker.ts";
import type { View } from "./settings-view.ts";

import {
  DECIDING, HOLDS, WRITER, board, byProject, creating, epicBoard, filedBy, inProgress, onDemand,
  planningBoard, ticket, trackerClaimedBy, twoPages, writerBoard,
} from "./server.test.support.ts";

test("grill is refused without a terminal, and a machine with no writer writes no tickets", async () => {
  const tracker = creating();
  const plain = board(4747, { writer: WRITER.writer }, {}, tracker);
  await assert.rejects(plain.api("POST", "/api/writer", { request: "a", mode: "grill" }), /grill needs tickets.terminal/);
  const none = board(4747, {}, {}, tracker);
  await assert.rejects(none.api("POST", "/api/writer", { request: "a" }), /this machine names no tickets.writer, so it writes no tickets/);
  const [, config] = await none.api("GET", "/api/config", {}) as [number, any];
  assert.equal(config.writer, false, "the board hides New ticket");
  const [, configured] = await board(4747, WRITER, {}, tracker).api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual([configured.writer, configured.writerGrill, configured.repos], [true, true, ["nbl-ui-netbox", "platform-monorepo"]]);
  assert.ok(configured.priorities.includes("urgent"));
});

test("the settings save the ticket writer's model and effort apart from the others, and an empty value clears each", async () => {
  const served = board(4747, WRITER);
  const [, saved] = await served.api("POST", "/api/choice", { writerModel: "sonnet", writerEffort: "max" }) as [number, any];
  assert.deepEqual(saved.choice, { model: "opus", effort: "high", planModel: "opus", planEffort: "high", writerModel: "sonnet", writerEffort: "max" });
  const [, cleared] = await served.api("POST", "/api/choice", { writerEffort: "" }) as [number, any];
  assert.deepEqual(cleared.choice, { model: "opus", effort: "high", planModel: "opus", planEffort: "high", writerModel: "sonnet" }, "an empty effort clears the writer's effort alone");
  assert.equal("writerEffort" in JSON.parse(readFileSync(join(served.dir, "choice.json"), "utf8")), false, "and the file names no value for it");
  await assert.rejects(served.api("POST", "/api/choice", { writerModel: "gpt" }), /model must be one of/);
  await assert.rejects(served.api("POST", "/api/choice", { writerEffort: "huge" }), /effort must be one of/);
  assert.deepEqual(served.ticks, [], "a setting for new runs wakes nothing");
  writeFileSync(join(served.dir, "choice.json"), JSON.stringify({ writerModel: "gpt-9", writerEffort: "max" }));
  const [, config] = await served.api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual(config.choice, { model: "opus", effort: "high", planModel: "opus", planEffort: "high", writerEffort: "max" }, "a saved writer model the board no longer offers reads as not chosen");
});

test("a new-ticket request is stamped with the writer's model and effort in force: the host file's, then the one chosen, then the host file's once cleared", async () => {
  const tracker = creating();
  let tick = 0;
  // The board is built once, and the choice changes between the requests: the next request takes the change, with no restart.
  const served = board(4747, { ...WRITER, writer: { run: WRITER.writer.run, model: "sonnet", effort: "medium" } }, { now: () => (tick += 1) }, tracker);
  const requestRun = async (request: string) => {
    const [, writers] = await served.api("POST", "/api/writer", { request }) as [number, any];
    return writers.runs.at(-1);
  };
  const host = await requestRun("Show requests");
  assert.deepEqual([host.model, host.effort], ["sonnet", "medium"], "with no choice, the host file's");
  await served.api("POST", "/api/choice", { writerModel: "opus", writerEffort: "max" });
  const chosen = await requestRun("Show more requests");
  assert.deepEqual([chosen.model, chosen.effort], ["opus", "max"], "the choice in force for the next request");
  await served.api("POST", "/api/choice", { writerModel: "", writerEffort: "" });
  await requestRun("Show the last requests");
  assert.deepEqual(served.store.get().writers?.map((run) => [run.model, run.effort]), [["sonnet", "medium"], ["opus", "max"], ["sonnet", "medium"]], "each request keeps the choice it was queued with");
});

test("A11-420: a request is stamped with the saved queue defaults only when it asks to queue its tickets, and a Settings change reaches the next request alone", async () => {
  let tick = 0;
  const served = board(4747, WRITER, { now: () => (tick += 1) }, creating());
  await served.api("POST", "/api/choice", { model: "sonnet", effort: "high", planModel: "opus", planEffort: "max", writerModel: "haiku", writerEffort: "low" });
  await served.api("POST", "/api/writer", { request: "Queue these", after: "queue" });
  await served.api("POST", "/api/choice", { model: "opus", effort: "max" });
  await served.api("POST", "/api/writer", { request: "Queue these too", after: "queue" });
  await served.api("POST", "/api/writer", { request: "Keep these", after: "backlog" });
  // Three requests are the most under way at once: the first ends, as a run does, so a fourth may be made, and keeps its stamp.
  served.store.set({ ...served.store.get(), writers: served.store.get().writers!.map((run, at) => (at === 0 ? { ...run, phase: "finished" as const, finishedAt: 4 } : run)) });
  const [, view] = await served.api("POST", "/api/writer", { request: "Keep these too" }) as [number, any];
  assert.deepEqual(served.store.get().writers?.map((run) => run.queueAfter ?? null), [{ model: "sonnet", effort: "high", plan: true }, { model: "opus", effort: "max", plan: true }, null, null],
    "the queue's model and effort, not the planner's or the writer's, read when each request was made; backlog, or no choice, stamps nothing");
  assert.deepEqual(view.runs[0].queueAfter, { model: "sonnet", effort: "high", plan: true }, "the page is shown what each run will queue on");
});

test("A11-420: an after that is not backlog or queue is refused with a sentence naming both, and no run is queued", async () => {
  const served = writerBoard();
  for (const after of ["later", "Queue", null, true]) {
    await assert.rejects(served.api("POST", "/api/writer", { request: "a", after }), new RegExp(`after must be "backlog" or "queue", not ${JSON.stringify(after)}$`), String(after));
  }
  assert.deepEqual(served.store.get().writers ?? [], [], "a refused request queues nothing");
  assert.deepEqual(served.ticks, [], "and wakes nothing");
});

test("A11-420: a run's tickets are queued in the order given, on the choice it was stamped with and planned first, through the checks POST /api/queue makes", async () => {
  const served = planningBoard();
  await served.api("POST", "/api/choice", { planModel: "opus", planEffort: "max" });
  const known = [{ ...ticket("NBF-1"), uploads: ["NBF-1-0001-plan-x.md"] }, ticket("NBF-2")];
  for (const listed of known) served.known.tickets.set(listed.key, listed);
  assert.deepEqual(await served.queueWritten(["NBF-2", "NBF-1"], { model: "sonnet", effort: "high", plan: true }, () => true), { queued: 2 });
  assert.deepEqual(served.store.get().entries.map((e) => [e.ticket.key, e.model, e.effort, e.plan ?? null]),
    [["NBF-2", "sonnet", "high", { model: "opus", effort: "max" }], ["NBF-1", "sonnet", "high", null]], "the order the run made them, each without a plan planned first");
});

test("A11-420: a request stopped while its tickets are read queues none: the stop is asked after the tracker's reads, just before the add", async () => {
  const asked: string[] = [];
  const tracker = createFakeTracker([ticket("NBF-1"), ticket("NBF-2")]);
  const reading = { ...tracker, read: async (key: string) => { asked.push(`read ${key}`); return tracker.read(key); } };
  const served = board(4747, {}, {}, reading);
  const stopped = await served.queueWritten(["NBF-1", "NBF-2"], { model: "sonnet", effort: "high", plan: false }, () => { asked.push("still wanted?"); return false; });
  assert.deepEqual(stopped, { refused: STOPPED_BEFORE_QUEUEING });
  assert.deepEqual(asked, ["read NBF-1", "read NBF-2", "still wanted?"], "asked once both tickets are read, before anything is added");
  assert.deepEqual(served.store.get().entries, [], "nothing is queued");
  assert.deepEqual(await served.queueWritten(["NBF-1", "NBF-2"], { model: "sonnet", effort: "high", plan: false }, () => true), { queued: 2 }, "POSITIVE CONTROL: a run still running queues them");
});

test("A11-420: a run's queueing is refused with the queue's own sentence when another instance holds a ticket, and nothing is queued; a parent it filed is queued as its sub-issues", async () => {
  const taken = board(4747, {}, {}, trackerClaimedBy(["NBF-1"], [inProgress("NBF-1"), ticket("NBF-2")]));
  assert.deepEqual(await taken.queueWritten(["NBF-2", "NBF-1"], { model: "sonnet", effort: "high", plan: true }, () => true),
    { refused: "NBF-1 is In Progress in the tracker and desk.99999999 claimed it, so another instance holds it" }, "refuseTaken's sentence, as /api/queue answers it");
  assert.deepEqual(taken.store.get().entries, [], "not even the ticket that is free");
  const parent = board(4747, {}, {}, createFakeTracker([{ ...ticket("A11-24"), children: ["A11-25"] }, ticket("A11-25"), ticket("A11-30")]));
  const queued = await parent.queueWritten(["A11-24", "A11-25", "A11-30"], { model: "sonnet", effort: "high", plan: false }, () => true);
  assert.deepEqual(queued, { queued: 2 }, "an epic a writer run filed, with its sub-issue, queues the sub-issue once and not the epic (A11-429)");
  assert.deepEqual(parent.store.get().entries.map((e) => e.ticket.key), ["A11-25", "A11-30"]);
  await assert.rejects(parent.queueWritten(["NBF-404"], { model: "sonnet", effort: "high", plan: false }, () => true), /no ticket NBF-404/, "a ticket that cannot be read throws, as the route's read does");
});

test("/api/config gives the ticket writer's host default, which is null on a machine that names no writer", async () => {
  const [, configured] = await board(4747, { ...WRITER, writer: { run: WRITER.writer.run, model: "sonnet", effort: "medium" } }).api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual(configured.writerDefault, { model: "sonnet", effort: "medium" });
  const [, none] = await board(4747).api("GET", "/api/config", {}) as [number, any];
  assert.equal(none.writerDefault, null);
  assert.equal(none.choice.writerModel, undefined, "nothing chosen: the choice names no writer model");
});

test("the run files its own tickets, so there is no approve or discard route: a ticket's path is not a route, and a request's stop and dismiss are as before", async () => {
  const served = writerBoard();
  await served.api("POST", "/api/writer", { request: "Show requests" });
  const [approve] = await served.api("POST", "/api/writer/w7/drafts/d1/approve", { draft: {} }) as [number, any];
  const [discard] = await served.api("POST", "/api/writer/w7/drafts/d1/discard", {}) as [number, any];
  assert.deepEqual([approve, discard], [404, 404], "POSITIVE CONTROL: the review's routes are gone");
  await served.api("POST", "/api/writer/w7/stop", {});
  await assert.rejects(served.api("POST", "/api/writer/w7/dismiss", {}), /stop the new-ticket request before you dismiss it/, "a run still under way is not dismissed");
});

test("POST /api/writer/dismiss-finished clears every finished request in one write, answers with the requests left, and leaves one still under way", async () => {
  const served = writerBoard();
  await served.api("POST", "/api/writer", { request: "First" });
  await served.api("POST", "/api/writer", { request: "Second", ...{} });
  served.store.set({ ...served.store.get(), writers: served.store.get().writers!.map((run, at) => (at === 0 ? { ...run, id: "wdone", phase: "finished" as const, finishedAt: 4, tickets: [] } : run)) });
  const [status, left] = await served.api("POST", "/api/writer/dismiss-finished", {}) as [number, any];
  assert.equal(status, 200);
  assert.equal(left.runs.length, 1, "the answer is the writers view after the clear");
  assert.deepEqual(served.store.get().writers?.map((run) => run.phase), ["queued"], "the finished one is gone from the persisted queue, the queued one stays");
  const [, again] = await served.api("POST", "/api/writer/dismiss-finished", {}) as [number, any];
  await served.api("POST", "/api/writer", { request: "Third" });
  served.store.set({ ...served.store.get(), writers: served.store.get().writers!.map((run, at) => ({ ...run, id: `wf${at}`, phase: "finished" as const, finishedAt: 5, tickets: [] })) });
  const [, named] = await served.api("POST", "/api/writer/dismiss-finished", { ids: ["wf0"] }) as [number, any];
  assert.deepEqual(named.runs.map((run: any) => run.id), ["wf1"], "a body naming ids clears those finished runs only, so one the page was not shown stays");
  assert.equal(again.runs.length, 1, "clearing with nothing finished is no error and changes nothing");
  const before = served.store.get().writers?.length;
  for (const ids of [7, "wf1", { 0: "wf1" }, [1], ["wf1", 2], null]) {
    await assert.rejects(served.api("POST", "/api/writer/dismiss-finished", { ids }), /ids must be a list of new-ticket request ids/, `ids ${JSON.stringify(ids)} is refused, not read as none named`);
  }
  assert.equal(served.store.get().writers?.length, before, "a refused body clears nothing");
});

test("a run's filed tickets show on the run as links, with their key and address, and the page's view holds no draft to review", async () => {
  const served = writerBoard();
  await served.api("POST", "/api/writer", { request: "Show requests" });
  const [, filing] = await served.api("GET", "/api/writer", {}) as [number, any];
  assert.deepEqual(filing.runs[0].tickets, [], "no ticket while the run is filing");
  assert.equal("drafts" in filing.runs[0], false, "the page is not sent drafts to review");
  filedBy(served, [{ key: "NBF-101", url: "https://linear.app/x/NBF-101", inPick: true }]);
  const [, after] = await served.api("GET", "/api/writer", {}) as [number, any];
  assert.deepEqual([after.runs[0].status, after.runs[0].tickets], ["done", [{ key: "NBF-101", url: "https://linear.app/x/NBF-101", inPick: true }]]);
  filedBy(served, [{ key: "NBF-102", url: null, inPick: false }]);
  const [, unaddressed] = await served.api("GET", "/api/writer", {}) as [number, any];
  assert.deepEqual(unaddressed.runs[0].tickets, [{ key: "NBF-102", url: null, inPick: false }], "a ticket the tracker has no address for is shown by its key");
});

test("stopping a run keeps what it wrote, and a request whose run is not known is refused by name", async () => {
  const served = board(4747, WRITER, {}, creating());
  await served.api("POST", "/api/writer", { request: "Show requests" });
  const [, stopped] = await served.api("POST", "/api/writer/w7/stop", {}) as [number, any];
  assert.deepEqual(served.ticks.filter((t) => t.startsWith("stop-writer")), ["stop-writer w7"], "the pool stops the run");
  assert.equal(stopped.runs.length, 1);
  await assert.rejects(served.api("POST", "/api/writer/nope/stop", {}), /no new-ticket request nope/);
});

test("A11-106: the feedback sweeps are each scheduled on the feedback cadence, and a sweep that throws does not stop the others", () => {
  const calls: string[] = [];
  const pool = {
    watchFeedback: () => { calls.push("watchFeedback"); throw new Error("the feed is down"); },
    releaseReviewers: () => { calls.push("releaseReviewers"); },
    retargetStacked: () => { calls.push("retargetStacked"); },
    rebaseStacked: async () => { calls.push("rebaseStacked"); },
    reviewNewHeads: () => { calls.push("reviewNewHeads"); },
  };
  const scheduled: { run: () => void; ms: number }[] = [];
  startFeedbackSweeps(pool, (run, ms) => { scheduled.push({ run, ms }); });
  assert.deepEqual(scheduled.map(({ ms }) => ms), [FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS], "each sweep is on the feedback cadence");
  const stderr = process.stderr.write;
  const said: string[] = [];
  process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof process.stderr.write;
  try {
    for (const { run } of scheduled) run();
  } finally {
    process.stderr.write = stderr;
  }
  assert.deepEqual(calls, ["watchFeedback", "releaseReviewers", "retargetStacked", "rebaseStacked", "reviewNewHeads"], "the failing sweep is said, and the others still run");
  assert.deepEqual(said, ["ticket:serve: the pull requests' feedback could not be read: the feed is down\n"]);
});

test("A11-106: the stacked pull requests' sweep is the one scheduled with retargetStacked, not another", () => {
  const retargeted: string[] = [];
  const scheduled: (() => void)[] = [];
  startFeedbackSweeps({ watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => { retargeted.push("retargetStacked"); }, rebaseStacked: async () => {}, reviewNewHeads: () => {} },
    (run) => { scheduled.push(run); });
  scheduled[2]();
  assert.deepEqual(retargeted, ["retargetStacked"], "the third sweep is retargetStacked");
});

test("A11-116: the stacked branches' sweep is scheduled on the feedback cadence, and a rebase that fails asynchronously is said, not lost", async () => {
  const scheduled: (() => void)[] = [];
  const ms: number[] = [];
  startFeedbackSweeps({ watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: () => Promise.reject(new Error("git is gone")), reviewNewHeads: () => {} },
    (run, every) => { scheduled.push(run); ms.push(every); });
  assert.equal(ms[3], FEEDBACK_MS, "the fourth sweep is the stacked branches'");
  const stderr = process.stderr.write;
  const said: string[] = [];
  process.stderr.write = ((line: string) => { said.push(line); return true; }) as typeof process.stderr.write;
  try {
    scheduled[3]();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.stderr.write = stderr;
  }
  assert.deepEqual(said, ["ticket:serve: the stacked branches could not be rebased: git is gone\n"]);
});

test("on demand: the config says the scopes are read one at a time, only where the list is the key's own and the source can read them", async () => {
  const [, own] = await board(4747, {}, {}, onDemand()).api("GET", "/api/config", {}) as [number, any];
  assert.equal(own.scopes, true);
  const [, team] = await board(4747, { pick: { team: "A11" } }, {}, onDemand()).api("GET", "/api/config", {}) as [number, any];
  assert.equal(team.scopes, false, "a team's list holds every ticket of it already");
  const [, bare] = await board(4747, {}, {}, onDemand({ people: undefined })).api("GET", "/api/config", {}) as [number, any];
  assert.equal(bare.scopes, false, "a source that cannot count who holds the tickets lists what it has");
});

test("on demand: /api/people answers who holds the tickets, read once and kept for the next asks, and never twice at once", async () => {
  let asked = 0;
  const served = board(4747, {}, {}, onDemand({ people: async () => { asked += 1; await new Promise((resolve) => setImmediate(resolve)); return HOLDS; } }));
  const [first, second] = await Promise.all([served.api("GET", "/api/people", {}), served.api("GET", "/api/people", {})]);
  assert.deepEqual([first, second], [[200, HOLDS], [200, HOLDS]]);
  await served.api("GET", "/api/people", {});
  assert.equal(asked, 1, "one read serves the asks that come while it runs and after it");
});

test("on demand: /api/tickets?assignee= answers a page of that scope with the next cursor, and the tickets join those the parents are read for", async () => {
  assert.deepEqual(await twoPages(board(4747, {}, {}, onDemand()), "assignee=ana"), [200, ["ana-first"], "c1", ["ana-c1"], null]);
});

test("on demand: an instance that lists everything at once answers neither /api/people nor a scope, and /api/tickets without a scope is the list as before", async () => {
  const served = board(4747, { pick: { team: "A11" } }, {}, onDemand());
  assert.equal((await served.api("GET", "/api/people", {}))[0], 404);
  assert.equal((await served.api("GET", "/api/tickets", {}, new URLSearchParams("assignee=ana")))[0], 404);
  const [, list] = await served.api("GET", "/api/tickets", {}) as [number, any[]];
  assert.deepEqual(list.map((t) => t.key), ["NBF-1"]);
});

test("on demand: the parents of a scope's tickets are read, as those of the first list are, so the Pick view can nest them", async () => {
  const read: string[] = [];
  const served = board(4747, {}, {}, onDemand({ scoped: async () => ({ tickets: [{ ...ticket("NBF-9"), parent: "NBF-8" }], next: null }), read: async (key) => { read.push(key); return ticket(key); } }));
  await served.api("GET", "/api/tickets", {}, new URLSearchParams("assignee=ana"));
  const [, parents] = await served.api("GET", "/api/parents", {}) as [number, any[]];
  assert.deepEqual([read, parents.map((t) => t.key)], [["NBF-8"], ["NBF-8"]]);
});

test("A11-378: a source that reads a project at a time is offered no whole-workspace scope: the config says projects and search, and neither /api/people nor a scope is answered", async () => {
  const served = board(4747, {}, {}, byProject());
  const [, config] = await served.api("GET", "/api/config", {}) as [number, any];
  assert.deepEqual([config.projects, config.search, config.scopes], [true, true, false]);
  assert.equal((await served.api("GET", "/api/people", {}))[0], 404);
  assert.equal((await served.api("GET", "/api/tickets", {}, new URLSearchParams("assignee=anyone")))[0], 404);
  const [, team] = await board(4747, { pick: { team: "A11" } }, {}, byProject()).api("GET", "/api/config", {}) as [number, any];
  assert.equal(team.projects, false, "a team's list holds every ticket of it already");
});

test("A11-378: /api/projects lists the tracker's projects, and /api/tickets?project= answers a page of one with the next cursor", async () => {
  const served = board(4747, {}, {}, byProject());
  assert.deepEqual(await served.api("GET", "/api/projects", {}), [200, [{ id: "p-web", name: "web" }]]);
  assert.deepEqual(await twoPages(served, "project=web"), [200, ["web-first"], "c1", ["web-c1"], null]);
  const older = board(4747, {}, {}, onDemand());
  assert.equal((await older.api("GET", "/api/projects", {}))[0], 404);
  assert.equal((await older.api("GET", "/api/tickets", {}, new URLSearchParams("project=web")))[0], 404);
});

test("A11-378: /api/search answers the tracker's matches, and a match can be queued as a listed ticket can", async () => {
  const served = board(4747, {}, {}, byProject());
  const [status, found] = await served.api("GET", "/api/search", {}, new URLSearchParams("q=VE-9")) as [number, any[]];
  assert.deepEqual([status, found.map((t) => t.key)], [200, ["found-VE-9"]]);
  const [queued] = await served.api("POST", "/api/queue", { keys: ["found-VE-9"], model: "opus", effort: "high" }) as [number, any];
  assert.equal(queued, 200);
  assert.equal((await board(4747, {}, {}, onDemand()).api("GET", "/api/search", {}, new URLSearchParams("q=x")))[0], 404, "a tracker that cannot search is not asked");
});

test("A11-476: /api/search with closed=1 asks the tracker for closed tickets too, and without it for open ones only", async () => {
  const asked: unknown[] = [];
  const served = board(4747, {}, {}, byProject({ search: async (text, options) => { asked.push(options); return [ticket(`found-${text}`)]; } }));
  assert.equal((await served.api("GET", "/api/search", {}, new URLSearchParams("q=x&closed=1")))[0], 200);
  assert.equal((await served.api("GET", "/api/search", {}, new URLSearchParams("q=x")))[0], 200);
  assert.deepEqual(asked, [{ closed: true }, {}]);
});

test("A11-476: the board serves the tracker write routes through its tracker source, and refuses one without confirm", async () => {
  const tracker = createFakeTracker([ticket("NBF-1")]);
  const served = board(4747, {}, {}, tracker);
  assert.deepEqual(await served.api("POST", "/api/tracker/NBF-1/comment", { body: "Checked.", confirm: true }), [200, { key: "NBF-1" }]);
  assert.deepEqual(tracker.comments, [{ key: "NBF-1", text: "Checked." }]);
  assert.equal((await served.api("POST", "/api/tracker/NBF-1/comment", { body: "Again." }))[0], 400);
  assert.equal(tracker.comments.length, 1);
});

test("HEY-248: removing the blocks relation through the board's route lets go of the wait its blocked run was queued for, and the pool is woken", async () => {
  const tracker = createFakeTracker([ticket("NBF-1"), ticket("NBF-2")]);
  const served = board(4747, {}, {}, tracker);
  served.queueTickets([ticket("NBF-2")], { model: "sonnet", effort: "high" }, { plan: false });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, stoppedForBlocker: { at: 1, keys: ["NBF-1", "NBF-3"], others: [] } })) });
  const ticksBefore = served.ticks.length;
  const [status] = await served.api("POST", "/api/tracker/NBF-1/unlink", { other: "NBF-2", kind: "blocks", reason: "its lease ended", confirm: true });
  assert.equal(status, 200);
  const stopped = served.store.get().entries.find((entry) => entry.ticket.key === "NBF-2")?.stoppedForBlocker;
  assert.deepEqual([stopped?.keys, stopped?.released?.map(({ key, by }) => [key, by])], [["NBF-3"], [["NBF-1", "unlink"]]]);
  assert.ok(served.ticks.length > ticksBefore, "the pool was woken");
});

test("preflight: the queue the page reads says why runs are held, in every answer that carries the queue, and null while none is", async () => {
  const served = board();
  const [, calm] = await served.api("GET", "/api/queue", {}) as [number, any];
  assert.equal(calm.held, null);
  served.hold({ name: "fontawesome login", reason: "EXPIRED: run assume repo-resources", since: 5 });
  const [, held] = await served.api("GET", "/api/queue", {}) as [number, any];
  assert.deepEqual(held.held, { name: "fontawesome login", reason: "EXPIRED: run assume repo-resources", since: 5 });
  assert.ok(Array.isArray(held.entries), "the queue itself is still there");
  const [, queued] = await served.api("POST", "/api/queue", { keys: ["VE-9"], model: "opus", effort: "high" }) as [number, any];
  assert.equal(queued.held?.name, "fontawesome login", "an answer to a queue change carries it too, so the banner does not flicker");
});

test("preflight: the answer to Queue its children carries why runs are held, as every other answer with the queue does", async () => {
  const served = epicBoard(async () => new Map());
  await served.api("GET", "/api/tickets", {});
  const [, calm] = await served.api("POST", "/api/queue-children", { key: "A11-24", model: "opus", effort: "high" }) as [number, any];
  assert.equal(calm.queue.held, null);
  served.hold({ name: "fontawesome login", reason: "EXPIRED: run assume repo-resources", since: 5 });
  const [, held] = await served.api("POST", "/api/queue-children", { key: "A11-24", model: "opus", effort: "high" }) as [number, any];
  assert.deepEqual(held.queue.held, { name: "fontawesome login", reason: "EXPIRED: run assume repo-resources", since: 5 });
  assert.ok(Array.isArray(held.queue.entries), "the queue itself is still there");
});

test("preflight: every answer that carries the queue carries the held state, so the notice cannot flicker off after an action", async () => {
  const served = epicBoard(async () => new Map());
  served.hold({ name: "disk", reason: "only 2 GB free", since: 5 });
  await served.api("GET", "/api/tickets", {});
  const answers: [string, string, Record<string, unknown>][] = [
    ["GET", "/api/queue", {}],
    ["POST", "/api/paused", { paused: false }],
    ["POST", "/api/max", { max: 2 }],
    ["POST", "/api/queue", { keys: ["A11-25"], model: "opus", effort: "high" }],
  ];
  for (const [method, path, body] of answers) {
    const [, answer] = await served.api(method, path, body) as [number, any];
    assert.equal(answer.held?.name, "disk", `${method} ${path}`);
  }
});

test("/api/settings reads the host file fresh on each request: a refused key shows its message, and an edit shows on the next read", async () => {
  const dir = tmpDir("ticket-server-settings-");
  const hostPath = join(dir, "host.json");
  const host = (tickets: Record<string, unknown>) => JSON.stringify({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: dir, tickets });
  writeFileSync(hostPath, host({ drafts: "yes", max: 2 }));
  const served = board(4747, {}, { hostPath });
  const [status, view] = await served.api("GET", "/api/settings", {}) as [number, View];
  assert.equal(status, 200);
  assert.equal(view.refusals.length, 1, "one refusal: the tickets block");
  assert.match(view.refusals[0].message, /`tickets\.drafts`/, "the refusal names the field");
  assert.equal(view.groups.flatMap((group) => group.rows).some((candidate) => candidate.key === "tickets.max"), false, "the refused block draws none of its keys");
  assert.ok(view.notes.some((note) => /declares no project/.test(note)), "a board-only machine says it declares no project");
  writeFileSync(hostPath, host({ drafts: false, max: 2 }));
  const [, again] = await served.api("GET", "/api/settings", {}) as [number, View];
  assert.deepEqual(again.refusals, [], "the edit is read at once, with no restart");
  const drafts = again.groups.flatMap((group) => group.rows).find((candidate) => candidate.key === "tickets.drafts");
  assert.deepEqual([drafts?.state, drafts?.value], ["disabled", "false"]);
});

test("/api/settings says a host file that cannot be read by its path, and is refused for a POST", async () => {
  const dir = tmpDir("ticket-server-settings-missing-");
  const hostPath = join(dir, "absent.json");
  const served = board(4747, {}, { hostPath });
  const [status, view] = await served.api("GET", "/api/settings", {}) as [number, View];
  assert.equal(status, 200);
  assert.deepEqual(view.refusals.map((r) => r.message), [`ticket mode: \`ATOMAUT_HOST\` names ${hostPath}, which cannot be read`]);
  const [posted] = await served.api("POST", "/api/settings", { drafts: false });
  assert.equal(posted, 404, "the settings page is read-only: no route takes a POST");
});

test("A11-132: the Settings edit routes preview, save and restore one file through the readers: a refused value is the reader's message, and a file is named by its kind only", async () => {
  const dir = tmpDir("ticket-server-edit-");
  const hostPath = join(dir, "host.json");
  writeFileSync(hostPath, JSON.stringify({ clones: { "nbl-ui-netbox": "/r/netbox" }, stateDir: dir, tickets: { drafts: true, max: 2 } }, null, 2));
  const before = readFileSync(hostPath, "utf8");
  const served = board(4747, {}, { hostPath });
  await assert.rejects(served.api("POST", "/api/settings/preview", { file: "host.json", changes: [{ key: "tickets.port", value: "x" }] }), /tickets\.port/);
  await assert.rejects(served.api("POST", "/api/settings/preview", { file: join(dir, "elsewhere.json"), changes: [] }), /file must be host\.json or project\.json/);
  assert.equal(readFileSync(hostPath, "utf8"), before, "a refused preview writes nothing");
  const [, preview] = await served.api("POST", "/api/settings/preview", { file: "host.json", changes: [{ key: "tickets.drafts", value: false }] }) as [number, { base: string; changes: { old: string; new: string }[] }];
  assert.deepEqual(preview.changes.map(({ old, new: now }) => [old, now]), [["true", "false"]]);
  await assert.rejects(served.api("POST", "/api/settings/save", { file: "host.json", changes: [{ key: "tickets.drafts", value: false }], base: preview.base }), /second confirmation/);
  const [saved] = await served.api("POST", "/api/settings/save", { file: "host.json", changes: [{ key: "tickets.drafts", value: false }], base: preview.base, confirmed: ["tickets.drafts"] }) as [number, unknown];
  assert.equal(saved, 200);
  assert.match(readFileSync(hostPath, "utf8"), /"drafts": false/);
  const [restored] = await served.api("POST", "/api/settings/restore", { file: "host.json" }) as [number, unknown];
  assert.equal(restored, 200);
  assert.equal(readFileSync(hostPath, "utf8"), before, "the restore puts the file back");
  const [posted] = await served.api("POST", "/api/settings", { drafts: false });
  assert.equal(posted, 404, "the read-only route takes no POST, and the edits have their own paths");
});

test("/api/settings reads the project of the host file the suite runs against, through the real project reader, and draws its keys", { skip: process.env.ATOMAUT_HOST ? false : "needs ATOMAUT_HOST, as the suite sets it" }, async () => {
  const served = board(4747, {}, { hostPath: process.env.ATOMAUT_HOST! });
  const [status, view] = await served.api("GET", "/api/settings", {}) as [number, View];
  assert.equal(status, 200);
  assert.equal(view.notes.some((note) => /declares no project/.test(note)), false, "a machine with a project declared is not a board-only one");
  assert.ok(view.groups.flatMap((group) => group.rows).some((candidate) => candidate.file === "project.json"), "the project's keys are drawn from its file");
});

test("A11-257: the page is sent no needsDecision for a ticket with an open decision, and the queue takes the ticket", async () => {
  const tracker: TicketSource = createFakeTracker([DECIDING, ticket("NBF-2")]);
  const served = board(4747, {}, {}, tracker);
  const [, tickets] = await served.api("GET", "/api/tickets", {}) as [number, any[]];
  assert.equal(tickets[0].needsDecision, undefined);
  const [status, queue] = await served.api("POST", "/api/queue", { keys: ["A11-50"], model: "opus", effort: "high" }) as [number, any];
  assert.equal(status, 200);
  assert.deepEqual(queue.entries.map((e: any) => e.ticket.key), ["A11-50"], "a ticket with an open decision is queued, not refused");
});

test("A11-257: Queue its children takes a sub-issue with an open decision with the rest", async () => {
  const sub = { ...ticket("A11-51"), description: "" } as Ticket;
  const tracker: TicketSource = {
    assigned: async () => [DECIDING],
    read: async (key) => (key === "A11-24" ? { ...ticket(key), children: ["A11-50", "A11-51"] } : key === "A11-50" ? DECIDING : key === "A11-51" ? sub : null),
    download: async () => [],
  };
  const served = board(4747, {}, {}, tracker);
  await served.api("GET", "/api/tickets", {});
  const [, answer] = await served.api("POST", "/api/queue-children", { key: "A11-24", model: "opus", effort: "high" }) as [number, any];
  assert.deepEqual([...answer.keys].sort(), ["A11-50", "A11-51"]);
  assert.doesNotMatch(String(answer.note), /open decision/);
});

test("A11-257: Grill, a person's own choice, still takes a ticket with an open decision: it queues a grill run on it that files nothing and keeps the text it started from, and is refused without a terminal or a settled ticket", async () => {
  const tracker: TicketSource = createFakeTracker([DECIDING, ticket("NBF-1")]);
  const served = board(4747, WRITER, {}, tracker);
  const [status, writers] = await served.api("POST", "/api/grill-ticket", { key: "A11-50" }) as [number, any];
  assert.equal(status, 200);
  assert.deepEqual(writers.runs.map((r: any) => [r.request, r.mode, r.status, r.ticket]), [["Grill A11-50", "grill", "queued", "A11-50"]]);
  assert.equal(writers.runs[0].startedFrom, undefined, "the text it started from is kept on the board, not sent to the page");
  assert.deepEqual([writers.runs[0].placement, writers.runs[0].form], ["auto", {}], "A11-199: a Grill on a ticket places nothing");
  const [, view] = await served.api("GET", "/api/queue", {}) as [number, any];
  assert.equal(view.writers[0].startedFrom, undefined, "the queue the page reads holds no Grill run's ticket text either");
  assert.deepEqual(served.ticks, ["tick"], "the pool is woken to start it");
  await assert.rejects(served.api("POST", "/api/grill-ticket", { key: "NBF-1" }), /NBF-1 has no open decision and no screen behaviour to grill/);
  await assert.rejects(served.api("POST", "/api/grill-ticket", { key: "A11-404" }), /no ticket A11-404/);
  const plain = board(4747, { writer: WRITER.writer }, {}, tracker);
  await assert.rejects(plain.api("POST", "/api/grill-ticket", { key: "A11-50" }), /Grill needs a terminal: name tickets.terminal in the host file/);
});
