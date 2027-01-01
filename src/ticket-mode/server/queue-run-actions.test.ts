/**
 * Tests of what the board does with a queue's runs: interventions and flakes, approve, respond to review, start anyway, retry, remove and stop, and the queue's CI and held figures.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { flakesPath, recordFlakes } from "../pull-reading/flakes.ts";
import type { FlakesView } from "../pull-reading/flakes.types.ts";
import type { InterventionsView } from "../queue/interventions.types.ts";
import { logEvent, logOf } from "../queue/run-log.ts";
import type { ConfigView } from "../read-routes/page-reads.ts";
import { board, queueFinished, ticket } from "./board-fixture.ts";
import type { ErrorBody } from "./http-access.types.ts";
import type { CiBudgetView, CiQueueView, CiStateView, DayDate, DayTotal, FlakeCount, IdleView, PhaseView, RecordsView, RecordView, StartedAnswer, TalkView } from "./queue-run-actions.types.ts";

const job = (labels: string[], minutes: number) => ({ labels, startedAt: "2026-10-25T10:00:00Z", completedAt: new Date(Date.parse("2026-10-25T10:00:00Z") + minutes * 60_000).toISOString() });

test("A11-257: /api/interventions answers the last 7 days and today's total, from the Needs-you cards and the fixes recorded", async () => {
  const noon = Date.UTC(2026, 9, 26, 12);
  const served = board({ port: 4747, ticketSettings: {}, extra: { now: () => noon } });
  const [status, empty] = await served.api("GET", "/api/interventions", { body: {} }) as [number, InterventionsView];
  assert.equal(status, 200);
  assert.equal(empty.today, 0);
  assert.deepEqual(empty.days.map((day: DayDate) => day.date), ["2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26"]);
  assert.deepEqual(empty.days.map((day: DayTotal) => day.total), [0, 0, 0, 0, 0, 0, 0]);
  served.store.set(logEvent(served.store.get(), "NBF-1", { at: noon - 86_400_000, body: { kind: "needs-you", reason: "outward-facing: post the note?" } }));
  const [fixed, after] = await served.api("POST", "/api/interventions", { body: { what: "restarted the stuck pool by hand", key: "NBF-1" } }) as [number, InterventionsView];
  assert.equal(fixed, 200);
  assert.equal(after.today, 1, "the answer to a record is the view after it");
  const [, read] = await served.api("GET", "/api/interventions", { body: {} }) as [number, InterventionsView];
  assert.deepEqual(read.days.slice(-2), [{ date: "2026-10-25", needsYou: 1, fixes: 0, total: 1, standoffs: 0, autoAnswers: 0, personAnswers: 0 }, { date: "2026-10-26", needsYou: 0, fixes: 1, total: 1, standoffs: 0, autoAnswers: 0, personAnswers: 0 }]);
  const [, queueAnswer] = await served.api("GET", "/api/queue", { body: {} }) as [number, object];
  assert.equal("interventions" in queueAnswer, false, "the queue's own answer does not carry the tally");
});

test("A11-300: /api/flakes lists the tests that flaked three times in seven days, from flakes.json in the board's state, and no other", async () => {
  const noon = Date.UTC(2026, 9, 26, 12);
  const served = board({ port: 4747, ticketSettings: {}, extra: { now: () => noon } });
  const [status, empty] = await served.api("GET", "/api/flakes", { body: {} }) as [number, FlakesView];
  assert.deepEqual([status, empty], [200, { limit: 3, days: 7, tests: [] }], "no log: nothing to fix");
  const flake = (test: string, days: number) => ({ test, check: "suite (2)", run: `https://github.com/a11ign/agent-org/actions/runs/${days}/job/1`, head: "fc707690".padEnd(40, "0"), pull: "https://github.com/a11ign/agent-org/pull/1946", at: noon - days * 86_400_000 });
  recordFlakes(flakesPath(served.settings.stateDir), [flake("a.test.ts > three", 0), flake("a.test.ts > three", 2), flake("a.test.ts > three", 4), flake("b.test.ts > two", 0), flake("b.test.ts > two", 1)], noon);
  const [, listed] = await served.api("GET", "/api/flakes", { body: {} }) as [number, FlakesView];
  assert.deepEqual(listed.tests.map(({ test, count }: FlakeCount) => [test, count]), [["a.test.ts > three", 3]]);
});

test("A11-300: /api/flakes says when flakes.json cannot be read, and does not read it as no flaky test", async () => {
  const served = board({ port: 4747, ticketSettings: {}, extra: { now: () => Date.UTC(2026, 9, 26, 12) } });
  mkdirSync(join(served.settings.stateDir, "tickets"), { recursive: true });
  writeFileSync(flakesPath(served.settings.stateDir), "{ not a list");
  const [status, view] = await served.api("GET", "/api/flakes", { body: {} }) as [number, FlakesView];
  assert.deepEqual([status, view.tests, /is not JSON/.test(String(view.unreadable))], [200, [], true]);
});

test("A11-257: /api/interventions refuses a fix with no `what`, and counts nothing", async () => {
  const served = board();
  await assert.rejects(served.api("POST", "/api/interventions", { body: {} }), /say what was fixed by hand/);
  await assert.rejects(served.api("POST", "/api/interventions", { body: { what: " ".repeat(3) } }), /say what was fixed by hand/);
  await assert.rejects(served.api("POST", "/api/interventions", { body: { what: "x", key: 7 } }), /key must be a ticket key/);
  assert.equal(served.store.get().interventions, undefined);
});

test("approve queues a finished run's draft pull requests again as a review run", async () => {
  const served = board();
  const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };
  await queueFinished(served, { kind: "draft-pr", prs: [pr] });
  await served.api("POST", "/api/queue/NBF-1/approve", { body: {} });
  const [entry] = served.store.get().entries;
  assert.deepEqual([entry.phase, entry.review], ["queued", [pr]]);
  assert.ok(served.ticks.includes("tick"), "approving wakes the pool");
});

const READY_PR = { repo: "app", url: "https://github.com/x/app/pull/1" };

test("Respond to review queues a review round of a run whose pull requests are ready, through the board", async () => {
  const served = board();
  await queueFinished(served, { kind: "reviewed", prs: [READY_PR] });
  await served.api("POST", "/api/queue/NBF-1/respond", { body: {} });
  const [entry] = served.store.get().entries;
  assert.deepEqual([entry.phase, entry.review, entry.asked], ["queued", [READY_PR], true]);
  assert.ok(served.ticks.includes("tick"), "responding wakes the pool");
});

test("HEY-636: a respond the operator run sends is marked as its own in the run's log, and a person's is not", async () => {
  const served = board();
  const roundOf = async (body: Record<string, string>) => {
    served.store.set({ ...served.store.get(), entries: [] });
    await queueFinished(served, { kind: "reviewed", prs: [READY_PR] });
    await served.api("POST", "/api/queue/NBF-1/respond", { body });
    return present(logOf(served.store.get(), "NBF-1").findLast(({ kind }) => kind === "round"), "the round's event");
  };
  const operators = await roundOf({ by: "operator" });
  const persons = await roundOf({});
  assert.deepEqual([operators.operator, persons.operator], [true, undefined]);
});

test("A11-154: Respond to review goes through the pool: a run that ended needs-human with a pull request open gets its round, and a press that cannot act answers why", async () => {
  const served = board();
  await queueFinished(served, { kind: "needs-human", reason: "which colour?" });
  const before = served.ticks.length;
  const press = () => served.api("POST", "/api/queue/NBF-1/respond", { body: {} });
  await assert.rejects(press(), /NBF-1 has no pull request open, so there is no feedback to answer/, "the refusal reaches the response");
  assert.deepEqual(served.ticks.slice(before), ["respond NBF-1"], "the pool was asked, and nothing was woken for a refusal");
  assert.equal(served.store.get().entries[0].phase, "finished");
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, review: [READY_PR], pullStates: { [READY_PR.url]: "open" } })) });
  await press();
  const [entry] = served.store.get().entries;
  assert.deepEqual([entry.phase, entry.review, entry.asked], ["queued", [READY_PR], true]);
  assert.ok(served.ticks.includes("tick"), "responding wakes the pool");
  await assert.rejects(press(), /a round is already queued for NBF-1/, "a second press says a round is queued");
});

test("A11-125: Start anyway, through the board, records the overlap it passes and wakes the pool, and refuses a run that overlaps nothing", async () => {
  const served = board();
  const holder = { ticket: { key: "NBF-1", title: "t", url: "" }, repos: [], model: "opus", effort: "high", queuedAt: 1, phase: "running", paths: ["nbl-ui-netbox:src/pool.ts"] };
  const waiting = { ...holder, ticket: { key: "NBF-2", title: "t", url: "" }, phase: "queued", paths: ["nbl-ui-netbox:src/"] };
  const free = { ...holder, ticket: { key: "NBF-3", title: "t", url: "" }, phase: "queued", paths: ["nbl-ui-netbox:docs/"] };
  served.store.set({ ...served.store.get(), entries: [holder, waiting, free] as never });
  await assert.rejects(served.api("POST", "/api/queue/NBF-3/start-anyway", { body: {} }), /nothing overlaps NBF-3 now, so there is no overlap to start past/);
  assert.equal(served.ticks.length, 0, "a refusal wakes nothing");
  await served.api("POST", "/api/queue/NBF-2/start-anyway", { body: {} });
  const [, passed] = served.store.get().entries;
  assert.deepEqual([passed.overlapOverride?.holder, passed.overlapOverride?.path], ["NBF-1", "src/"], "the overlap it passed is recorded on the run");
  assert.ok(served.ticks.includes("tick"), "starting anyway wakes the pool");
});

test("HEY-297: a start-anyway that gives a reason records it in the ticket's Decisions, starts the run past its overlap and wakes the pool", async () => {
  const tracker = createFakeTracker([ticket("NBF-1"), ticket("NBF-2")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  const holder = { ticket: { key: "NBF-1", title: "t", url: "" }, repos: [], model: "opus", effort: "high", queuedAt: 1, phase: "running", paths: ["nbl-ui-netbox:src/pool.ts"] };
  const waiting = { ...holder, ticket: { key: "NBF-2", title: "t", url: "" }, phase: "queued" };
  served.store.set({ ...served.store.get(), entries: [holder, waiting] as never });
  const [status, answer] = await served.api("POST", "/api/queue/NBF-2/start-anyway", { body: { reason: "the host is idle" } }) as [number, StartedAnswer];
  assert.deepEqual([status, answer.startedAnyway.past], [200, "NBF-1"]);
  assert.match(present(await tracker.read("NBF-2"), "the NBF-2 ticket read from the tracker").description, /\*\*Decision:\*\* Start anyway: the host is idle \(it overlapped NBF-1 on src\/pool\.ts\)/);
  assert.equal(served.store.get().entries[1].overlapOverride?.holder, "NBF-1");
  assert.ok(served.ticks.includes("tick"));
});

test("A11-355: Retry is the pool's: a run it retries answers 200 with the run queued, and one it cannot retry answers 409 saying why, not a 200 over an unchanged run", async () => {
  const served = board();
  await queueFinished(served, { kind: "needs-human", reason: "which colour?" });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, workspace: "w1", pane: "w1:p1" })) });
  const [refused, refusal] = await served.api("POST", "/api/queue/NBF-1/retry", { body: {} }) as [number, ErrorBody];
  assert.equal(refused, 409);
  assert.equal(refusal.error, "NBF-1 still holds its workspace: close it first, so it was not retried");
  assert.equal(served.store.get().entries[0].phase, "finished", "and the run is as it was");
  const [absent, nobody] = await served.api("POST", "/api/queue/NBF-9/retry", { body: {} }) as [number, ErrorBody];
  assert.deepEqual([absent, nobody.error], [409, "NBF-9 is not on the board, so it was not retried"]);
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, workspace: undefined, pane: undefined })) });
  const [ok, view] = await served.api("POST", "/api/queue/NBF-1/retry", { body: {} }) as [number, PhaseView];
  assert.deepEqual([ok, view.entries[0].phase, served.ticks.filter((tick) => tick.startsWith("retry"))], [200, "queued", ["retry NBF-1", "retry NBF-9", "retry NBF-1"]]);
});

test("HEY-627: the dismiss route asks the pool to refuse an open pull request only when the body's refuseOpenPull is true", async () => {
  const served = board();
  for (const body of [{}, { refuseOpenPull: "true" }, { refuseOpenPull: 1 }, { refuseOpenPull: true }]) await served.api("POST", "/api/queue/NBF-1/dismiss", { body });
  assert.deepEqual(served.ticks.filter((tick) => tick.startsWith("dismiss")), ["dismiss NBF-1", "dismiss NBF-1", "dismiss NBF-1", "dismiss NBF-1, refusing an open pull request"]);
});

test("remove, stop, close, dismiss and max go through the board", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", { body: {} });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1", "NBF-2"], model: "sonnet", effort: "high" } });
  await served.api("POST", "/api/queue/NBF-1/remove", { body: {} });
  await served.api("POST", "/api/queue/NBF-2/stop", { body: {} });
  await served.api("POST", "/api/queue/NBF-2/close", { body: {} });
  await served.api("POST", "/api/queue/NBF-2/dismiss", { body: {} });
  await served.api("POST", "/api/max", { body: { max: 5 } });
  assert.deepEqual(served.store.get().entries.map((entry) => entry.ticket.key), ["NBF-2"]);
  assert.ok(served.ticks.includes("remove NBF-1"), "Remove is the pool's, which puts a queued run's ticket back before the run leaves the queue");
  assert.ok(served.ticks.includes("stop NBF-2"));
  assert.ok(served.ticks.includes("close NBF-2"), "a parked run's workspace is the pool's to close");
  assert.ok(served.ticks.includes("dismiss NBF-2"), "Dismiss is the pool's, which closes a parked run's workspace before the run leaves the board");
  assert.equal(served.store.get().max, 5);
});

test("HEY-5: a run's input action is the pool's typing, and the list sends the run's idle clock for needs_attention", async () => {
  const typed: unknown[] = [];
  const served = board({ port: 4747, ticketSettings: {}, extra: {} });
  const pool = { typeIntoPane: async (key: string, input: unknown) => { typed.push([key, input]); return { key, pane: "w1:p1", sent: "keys esc", screen: null }; } };
  const typing = board({ port: 4747, ticketSettings: {}, extra: { pool: pool as never } });
  assert.deepEqual(await typing.api("POST", "/api/queue/NBF-1/input", { body: { keys: ["esc"] } }), [200, { key: "NBF-1", pane: "w1:p1", sent: "keys esc", screen: null }]);
  assert.deepEqual(typed, [["NBF-1", { kind: "keys", keys: ["esc"] }]]);
  assert.deepEqual(await served.api("POST", "/api/queue/NBF-1/input", { body: { keys: ["esc"] } }), [501, { error: "this board's pool types into no pane" }]);
  await served.api("GET", "/api/tickets", { body: {} });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, phase: "running" as const, idleSince: 3, idleBackground: true as const })) });
  const [, view] = await served.api("GET", "/api/queue", { body: {} }) as [number, IdleView];
  assert.deepEqual([view.entries[0].idleSince, view.entries[0].idleBackground], [3, true]);
});

test("HEY-5: the board's pull request review route is the pool's review, and a board whose pool has none says so", async () => {
  const asked: unknown[] = [];
  const pool = { review: async (url: string, how: unknown) => { asked.push([url, how]); return { said: "started reviewer-7" }; } };
  const body = { pull: "https://github.com/a11ign/lab/pull/7", restart: true, confirm: true };
  assert.deepEqual(await board({ port: 4747, ticketSettings: {}, extra: { pool: pool as never } }).api("POST", "/api/pulls/review", { body }), [200, { said: "started reviewer-7" }]);
  assert.deepEqual(asked, [["https://github.com/a11ign/lab/pull/7", { restart: true }]]);
  assert.deepEqual(await board().api("POST", "/api/pulls/review", { body }), [501, { error: "this board's pool starts no review by hand" }]);
});

test("A11-91: Apply and Discard edit go through the pool, and only as a person's POST", async () => {
  const served = board();
  await served.api("POST", "/api/queue/NBF-1/apply-edit", { body: {} });
  await served.api("POST", "/api/queue/NBF-1/discard-edit", { body: {} });
  assert.deepEqual(served.ticks.filter((tick) => tick !== "tick"), ["apply-edit NBF-1", "discard-edit NBF-1"], "the pool applies and discards, in the order asked");
});

test("A11-167: the queue is sent to the page without the copies of the ticket's text the board keeps to tell a change by, and with the change it shows", async () => {
  const served = board();
  await served.api("GET", "/api/tickets", { body: {} });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  const read = { updatedAt: "2026-10-21T09:00:00.000Z", hash: "0".repeat(64), description: "The ticket as it was.", readAt: 1 };
  const change = { at: 5, from: "The ticket as it was.", to: "The ticket now." };
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, briefedAgainst: read, plannerRead: read, plannedAgainst: { ...read, files: [], named: [] }, ticketChange: change })) });
  const [, queue] = await served.api("GET", "/api/queue", { body: {} }) as [number, RecordsView];
  assert.deepEqual([queue.entries[0].briefedAgainst, queue.entries[0].plannedAgainst], [undefined, undefined]);
  assert.equal(queue.entries[0].plannerRead, undefined, "nor the planner's read (HEY-253)");
  const [, page] = await served.api("GET", "/api/queue/NBF-1", { body: {} }) as [number, RecordView];
  assert.equal(page.entry.plannerRead, undefined, "and the run's own page is not sent it either");
  assert.deepEqual(queue.entries[0].ticketChange, change, "the page draws What changed from the change");
  assert.ok(served.store.get().entries[0].briefedAgainst !== undefined, "the board's own copy is kept");
  const more = [change, { ...change, at: 6, to: "The ticket later." }];
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, ticketChanges: more, talkFrom: { ...entry, briefedAgainst: read } })) });
  const [, again] = await served.api("GET", "/api/queue", { body: {} }) as [number, TalkView];
  assert.deepEqual(again.entries[0].ticketChanges, [more[1]], "only the latest change is drawn");
  assert.equal(again.entries[0].talkFrom.briefedAgainst, undefined, "and a talk session's copy of the run it replaced is sent as that run is");
});

test("A11-261: /api/queue sends each run's CI as figures and where the ticket stands against its budget, and not the workflow runs the board keeps them from", async () => {
  const served = board({ port: 4747, ticketSettings: { ciBudgetMinutes: 100 } });
  await served.api("GET", "/api/tickets", { body: {} });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  const run = (id: number, jobs: ReturnType<typeof job>[]) => ({ id, headSha: `head-${id}`, createdAt: "2026-10-25T10:00:00Z", status: "completed" as const, jobs });
  const ciSpend = { "NBF-1": { readAt: 1, runs: { 1: run(1, [job(["macos-14"], 6)]), 2: run(2, [job(["ubuntu-latest"], 5), job(["windows-latest"], 10)]) } } };
  served.store.set({ ...served.store.get(), ciSpend, entries: served.store.get().entries.map((entry) => ({ ...entry, ciSince: 0 })) });
  const [, queue] = await served.api("GET", "/api/queue", { body: {} }) as [number, CiQueueView];
  assert.deepEqual(queue.entries[0].ci, { run: { pushes: 2, jobs: 3, weighted: 85 }, ticket: { pushes: 2, jobs: 3, weighted: 85 }, budget: 100, state: "ok" }, "60 for six macOS minutes, 20 for ten Windows ones, and 5 for the Linux ones");
  assert.equal(queue.ciSpend, undefined, "the workflow runs stay on the board");
  assert.ok(served.store.get().ciSpend !== undefined, "and the board keeps them");
  served.store.set({ ...served.store.get(), ciSpend: { "NBF-1": { ...ciSpend["NBF-1"], runs: { ...ciSpend["NBF-1"].runs, 3: run(3, [job(["macos-14"], 12)]) } } } });
  const [, over] = await served.api("GET", "/api/queue", { body: {} }) as [number, CiStateView];
  assert.equal(over.entries[0].ci?.state, "held", "205 weighted minutes of a budget of 100");
  served.store.set({ ...served.store.get(), ciBudget: 1000 });
  const [, live] = await served.api("GET", "/api/queue", { body: {} }) as [number, CiBudgetView];
  assert.deepEqual([live.entries[0].ci?.budget, live.entries[0].ci?.state, live.ciBudget], [1000, "ok", undefined], "HEY-122: the budget the sweep applied, not the one the board started with");
});

/** Each line written to stderr from now on, until the returned value is disposed of. */
function listenToStderr() {
  const written: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return { written, [Symbol.dispose]: () => { process.stderr.write = original; } };
}

test("HEY-447: a changed max is one line in the board's log that says who set it, and an unchanged one is none", async () => {
  const served = board();
  using stderr = listenToStderr();
  await served.api("POST", "/api/max", { body: { max: 10, by: "set_max" } });
  await served.api("POST", "/api/max", { body: { max: 10, by: "set_max" } });
  await served.api("POST", "/api/max", { body: { max: 4 } });
  assert.deepEqual(stderr.written.filter((line) => line.includes("max set")), ["ticket:serve: max set from 3 to 10 by set_max\n", "ticket:serve: max set from 10 to 4 by the page\n"]);
});

test("HEY-447: /api/config says where the number of slots comes from, and the host file's own number", async () => {
  const hostPath = join(temporaryDirectory("max-source-"), "host.json");
  writeFileSync(hostPath, JSON.stringify({ tickets: { max: 4 } }));
  const served = board({ port: 4747, ticketSettings: { max: 4 }, extra: { hostPath } });
  const source = async () => {
    const [, config] = await served.api("GET", "/api/config", { body: {} }) as [number, ConfigView];
    return [config.maxSource, config.hostMax];
  };
  assert.deepEqual(await source(), ["host.json", 4]);
  writeFileSync(join(served.dir, "queue.json"), JSON.stringify({ max: 9 }));
  assert.deepEqual(await source(), ["queue.json", 4]);
});

/** A board made with `extra`, with NBF-1 queued, whose pool takes a removed run off the store. */
async function queuedBoard(extra: Parameters<typeof board>[0] = {}) {
  const served = board(extra);
  await served.api("GET", "/api/tickets", { body: {} });
  await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high" } });
  return served;
}

const REMOVE = "/api/queue/NBF-1/remove";

test("HEY-574: a person's Remove is recorded with the key, the time and who they are", async () => {
  const removals = await Promise.all([{ who: "Ada" }, {}, { who: " " }].map(async (body) => {
    const served = await queuedBoard();
    await served.api("POST", REMOVE, { body });
    return served.store.get().removals;
  }));
  assert.deepEqual(removals, [{ "NBF-1": { at: 7, who: "Ada" } }, { "NBF-1": { at: 7, who: "a person" } }, { "NBF-1": { at: 7, who: "a person" } }]);
});

test("HEY-574: a who that is not text is refused before anything is removed", async () => {
  const served = await queuedBoard();
  await assert.rejects(served.api("POST", REMOVE, { body: { who: 7 } }), /who must be the name the removal is recorded under/);
  assert.deepEqual([served.store.get().entries.length, served.ticks.includes("remove NBF-1")], [1, false]);
});

test("HEY-574: a key with no run and a queued talk session record nothing", async () => {
  const served = await queuedBoard();
  await served.api("POST", "/api/queue/NBF-9/remove", { body: {} });
  const [queued] = served.store.get().entries;
  served.store.set({ ...served.store.get(), entries: [{ ...queued, talk: true, talkFrom: { ...queued, phase: "finished" } }] });
  await served.api("POST", REMOVE, { body: {} });
  assert.deepEqual([served.store.get().entries.map(({ phase }) => phase), served.store.get().removals], [["finished"], {}], "the person's queueing before set an empty record");
});

test("HEY-574: a refused Remove records nothing", async () => {
  const quiet = await queuedBoard();
  const served = await queuedBoard({ extra: { pool: { ...quiet.pool, tick: async () => {}, remove: async () => { throw new Error("NBF-1 is running"); } } } });
  const [status] = await served.api("POST", REMOVE, { body: {} }) as [number, unknown];
  assert.deepEqual([status, served.store.get().removals], [409, {}]);
});

test("HEY-574: the answer route passes on who answered, leaves it out when unnamed, and refuses one that is not text", async () => {
  const given: unknown[] = [];
  const quiet = await queuedBoard();
  const served = await queuedBoard({ extra: { pool: { ...quiet.pool, tick: async () => {}, answer: async (_key: string, reply: unknown) => { given.push(reply); return { written: true, delivered: true }; } } } });
  const answer = (body: Record<string, unknown>) => served.api("POST", "/api/queue/NBF-1/answer", { body });
  await answer({ answer: "yes", who: "Ada" });
  await answer({ answer: "yes" });
  await assert.rejects(answer({ answer: "yes", who: 7 }), /who must be the name the answer is recorded under/);
  assert.deepEqual(given, [{ answer: "yes", who: "Ada" }, { answer: "yes" }]);
});
