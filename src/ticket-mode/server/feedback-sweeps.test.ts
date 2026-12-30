/**
 * Tests of the board's scheduled sweeps: each runs on the feedback cadence, a failing one is said without stopping the others, and what each one does.
 */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { loadLedger, saveLedger, withDescent } from "../board-filing/ledger.ts";
import { duringBoardStop } from "../pool/board-stop.ts";
import { logOf } from "../queue/run-log.ts";
import type { QueueView } from "../queue-view/queue-view.ts";
import { type BoardDependencies, FEEDBACK_MS, REVIEW_START_MS, STALL_LOOK_MS, startFeedbackSweeps } from "../server.ts";
import { claimantOf } from "../settings/instance-identity.ts";
import { board, inProgress, KEY, sayingOnStderr, sayingOnStderrSync, ticket } from "./board-fixture.ts";
import type { QueuedLogLine, ScheduledSweep, Settled, TurnRun } from "./feedback-sweeps.types.ts";
import { idleBlockersOf, retroOf } from "./serving/queue-sweeps.ts";
import { overrideOf } from "./serving/timers.ts";

test("A11-106: the feedback sweeps are each scheduled on the feedback cadence, and a sweep that throws does not stop the others", () => {
  const calls: string[] = [];
  const pool = {
    watchFeedback: () => { calls.push("watchFeedback"); throw new Error("the feed is down"); },
    releaseReviewers: () => { calls.push("releaseReviewers"); },
    retargetStacked: () => { calls.push("retargetStacked"); },
    rebaseStacked: async () => { calls.push("rebaseStacked"); },
    reviewNewHeads: () => { calls.push("reviewNewHeads"); },
  };
  const scheduled: ScheduledSweep[] = [];
  startFeedbackSweeps(pool, (run, ms) => { scheduled.push({ run, ms }); });
  assert.deepEqual(scheduled.map(({ ms }) => ms), [FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS], "each sweep is on the feedback cadence");
  const said: string[] = [];
  sayingOnStderrSync(said, () => {
    for (const { run } of scheduled) run();
  });
  assert.deepEqual(calls, ["watchFeedback", "releaseReviewers", "retargetStacked", "rebaseStacked", "reviewNewHeads"], "the failing sweep is said, and the others still run");
  assert.deepEqual(said, ["ticket:serve: the pull requests' feedback could not be read: the feed is down\n"]);
});

test("A11-106: the stacked pull requests' sweep is the one scheduled with retargetStacked, not another", () => {
  const retargeted: string[] = [];
  const scheduled: TurnRun[] = [];
  startFeedbackSweeps({ watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => { retargeted.push("retargetStacked"); }, rebaseStacked: async () => {}, reviewNewHeads: () => {} },
    (run) => { scheduled.push(run); });
  scheduled[2]();
  assert.deepEqual(retargeted, ["retargetStacked"], "the third sweep is retargetStacked");
});

test("A11-116: the stacked branches' sweep is scheduled on the feedback cadence, and a rebase that fails asynchronously is said, not lost", async () => {
  const scheduled: TurnRun[] = [];
  const ms: number[] = [];
  startFeedbackSweeps({ watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: () => Promise.reject(new Error("git is gone")), reviewNewHeads: () => {} },
    (run, every) => { scheduled.push(run); ms.push(every); });
  assert.equal(ms[3], FEEDBACK_MS, "the fourth sweep is the stacked branches'");
  const said: string[] = [];
  await sayingOnStderr(said, async () => {
    scheduled[3]();
    await new Promise((resolve) => setImmediate(resolve));
  });
  assert.deepEqual(said, ["ticket:serve: the stacked branches could not be rebased: git is gone\n"]);
});

/** The sweeps `startFeedbackSweeps` schedules over an idle pool and the board's own sweeps `board`, in order. */
function scheduledWith(board: Parameters<typeof startFeedbackSweeps>[2]): ScheduledSweep[] {
  const pool = { watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, reviewNewHeads: () => {} };
  const scheduled: ScheduledSweep[] = [];
  startFeedbackSweeps(pool, (run, ms) => { scheduled.push({ run, ms }); }, board);
  return scheduled;
}

/**
 * What the server writes to stderr while a scheduled sweep runs and settles.
 * @param run the scheduled sweep to run
 */
async function saidWhileRunning(run: TurnRun): Promise<string[]> {
  const said: string[] = [];
  await sayingOnStderr(said, async () => {
    run();
    await new Promise((resolve) => setImmediate(resolve));
  });
  return said;
}

test("A11-255: the dependency sweep is scheduled on the feedback cadence beside the others, and a failure of it is said when it settles, without stopping the rest", async () => {
  assert.equal(scheduledWith({}).length, 5, "without the board's sweep there are five, as before");
  const calls: string[] = [];
  const scheduled = scheduledWith({ dependencyUpdates: () => { calls.push("dependencyUpdates"); return Promise.reject(new Error("the code host is down")); } });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array.from({ length: 6 }, () => FEEDBACK_MS));
  const said = await saidWhileRunning(scheduled[5].run);
  assert.deepEqual(calls, ["dependencyUpdates"]);
  assert.deepEqual(said, ["ticket:serve: the dependency updates could not be turned into tickets: the code host is down\n"]);
});

test("A11-347: the idle-blocker sweep is scheduled on the feedback cadence beside the others, and a failure of it is said when it settles, without stopping the rest", async () => {
  assert.equal(scheduledWith({}).length, 5, "without the board's sweep there are five, as before");
  const calls: string[] = [];
  const scheduled = scheduledWith({ idleBlockers: () => { calls.push("idleBlockers"); return Promise.reject(new Error("the tracker is down")); } });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array.from({ length: 6 }, () => FEEDBACK_MS), "on the feedback cadence, a sweep of its own");
  const said = await saidWhileRunning(scheduled[5].run);
  assert.deepEqual(calls, ["idleBlockers"]);
  assert.deepEqual(said, ["ticket:serve: the tickets that hold queued runs back with no run could not be completed or queued: the tracker is down\n"]);
});

test("A11-432: the daily retro is scheduled on the feedback cadence beside the others, and a failure of it is said when it settles, without stopping the rest", async () => {
  const scheduled = scheduledWith({ idleBlockers: () => {}, retro: () => Promise.reject(new Error("the outcome log is not JSON")) });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array.from({ length: 7 }, () => FEEDBACK_MS), "on the feedback cadence, a sweep of its own");
  const said = await saidWhileRunning(scheduled[6].run);
  assert.deepEqual(said, ["ticket:serve: the daily retro could not write the lessons: the outcome log is not JSON\n"]);
});

test("A11-555: the operator run is scheduled on the feedback cadence after the retro, and a failure of it is said when it settles, without stopping the rest", async () => {
  const scheduled = scheduledWith({ idleBlockers: () => {}, retro: () => {}, operator: () => Promise.reject(new Error("operator-runs.json is not the operator's ledger")) });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array.from({ length: 8 }, () => FEEDBACK_MS), "a sweep of its own on the feedback cadence");
  const said = await saidWhileRunning(scheduled[7].run);
  assert.deepEqual(said, ["ticket:serve: the operator run could not read the board or its ledger: operator-runs.json is not the operator's ledger\n"]);
});

test("A11-432: the board's retro sweep does nothing while tickets.lessons is off: no model is asked and no lessons are written", async () => {
  const served = board({ port: 4747, ticketSettings: { lessons: false } });
  await retroOf(served, { settings: served.settings, now: () => 7 } as BoardDependencies)();
  assert.equal(existsSync(join(served.settings.stateDir, "tickets", "lessons")), false);
  assert.equal(existsSync(join(served.settings.stateDir, "tickets", "lessons-retro.json")), false);
});

test("A11-347: the board's idle-blocker sweep queues a ticket this instance claimed, on the saved choice, and wakes the pool; the same ticket claimed by nobody is left", async () => {
  const tracker = createFakeTracker([inProgress("NBF-9"), ticket("NBF-2")]);
  const served = board({ port: 4747, ticketSettings: {}, extra: {}, tracker });
  tracker.setClaimant("NBF-9", claimantOf(served.settings));
  served.queueTickets([ticket("NBF-2")], { model: "sonnet", effort: "high" }, { plan: false });
  served.store.set({ ...served.store.get(), entries: served.store.get().entries.map((entry) => ({ ...entry, blockers: [{ key: "NBF-9", state: "started", status: "In Progress", pulls: {} }] })) });
  await served.api("POST", "/api/choice", { body: { model: "sonnet", effort: "low" } });
  const sweep = idleBlockersOf(served, { settings: served.settings, source: tracker, key: KEY, queuePath: join(served.dir, "queue.json"), choicePath: join(served.dir, "choice.json"), codeHost: createFakeCodeHost(), now: () => 7, pool: served.pool } as BoardDependencies);
  served.ticks.length = 0;
  tracker.setClaimant("NBF-9", undefined);
  await sweep();
  assert.equal(served.store.get().entries.some((entry) => entry.ticket.key === "NBF-9"), false, "nobody claimed it: a person is on it");
  tracker.setClaimant("NBF-9", claimantOf(served.settings));
  await sweep();
  await sweep();
  const queued = served.store.get().entries.filter((entry) => entry.ticket.key === "NBF-9");
  assert.deepEqual(queued.map((entry) => [entry.phase, entry.model, entry.effort]), [["queued", "sonnet", "low"]], "queued once, on the saved choice");
  assert.ok(served.ticks.includes("tick"), "and the pool is woken");
});

test("A11-306: the first review of a green head is its own sweep, on a minute, beside the others on the feedback cadence", () => {
  const calls: string[] = [];
  const pool = { watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, reviewNewHeads: () => { calls.push("reviewNewHeads"); }, startGreenReviewers: () => { calls.push("startGreenReviewers"); } };
  const scheduled: ScheduledSweep[] = [];
  startFeedbackSweeps(pool, (run, ms) => { scheduled.push({ run, ms }); });
  assert.deepEqual(scheduled.map(({ ms }) => ms), [FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, FEEDBACK_MS, REVIEW_START_MS], "the full look at reviewers stays on the feedback cadence; the green heads' is the sixth");
  assert.ok(REVIEW_START_MS <= 60_000, "a green head is looked at at least once a minute, so a reviewer starts well within 2 minutes of the checks going green");
  scheduled[5].run();
  assert.deepEqual(calls, ["startGreenReviewers"], "and the sixth is the pool's startGreenReviewers, not reviewNewHeads");
});

test("A11-559: queueTickets marks a run queued with an origin as queued by the board for that reason, and one queued without as a person's", () => {
  const ticketBoard = board();
  ticketBoard.queueTickets([ticket("NBF-1")], { model: "sonnet", effort: "high" }, { plan: true, origin: { by: "board", reason: "idle-fill" } });
  ticketBoard.queueTickets([ticket("NBF-2")], { model: "sonnet", effort: "high" }, { plan: true });
  const queued = (key: string) => logOf(ticketBoard.store.get(), key).find((event) => event.kind === "queued");
  assert.deepEqual(queued("NBF-1"), { at: 7, kind: "queued", model: "sonnet", effort: "high", planFirst: false, by: "board", reason: "idle-fill" });
  assert.deepEqual(queued("NBF-2"), { at: 7, kind: "queued", model: "sonnet", effort: "high", planFirst: false });
});

test("A11-559: queueTickets with an origin leaves the origin off a ticket that was already on the board", () => {
  const ticketBoard = board();
  ticketBoard.queueTickets([ticket("NBF-1")], { model: "opus", effort: "medium" }, { plan: false });
  ticketBoard.queueTickets([ticket("NBF-1")], { model: "opus", effort: "medium" }, { plan: false, origin: { by: "board", reason: "idle-fill" } });
  assert.deepEqual(logOf(ticketBoard.store.get(), "NBF-1").filter((event) => event.kind === "queued").map((event) => (event as QueuedLogLine).by), [undefined]);
});

test("A11-559: the idle fill is scheduled on the feedback cadence beside the others, and a failure of it is said when it settles", async () => {
  const scheduled = scheduledWith({ idleFill: () => Promise.reject(new Error("the ledger is not JSON")) });
  assert.deepEqual(scheduled.map(({ ms }) => ms), Array.from({ length: 6 }, () => FEEDBACK_MS));
  const said = await saidWhileRunning(scheduled[5].run);
  assert.deepEqual(said, ["ticket:serve: the idle slots could not be filled from the ready backlog: the ledger is not JSON\n"]);
});

test("A11-559: /api/queue sends the idle fill's count of the day beside its cap, and says it is off when the setting is", async () => {
  const on = board();
  const [, queue] = await on.api("GET", "/api/queue", { body: {} }) as [number, QueueView];
  assert.deepEqual(queue.idleFill, { on: true, count: 0, cap: 10 });
  writeFileSync(join(on.dir, "idle-fill.json"), JSON.stringify({ day: new Date().toISOString().slice(0, 10), keys: ["A11-1"] }));
  const off = board({ port: 4747, ticketSettings: { idleFill: { enabled: false, perDay: 3 } } });
  const [, offQueue] = await off.api("GET", "/api/queue", { body: {} }) as [number, QueueView];
  assert.deepEqual(offQueue.idleFill, { on: false, count: 0, cap: 3 });
});

test("HEY-324: a queue request from the operator run is logged as the board's own, and a filed finding is marked so", async () => {
  const served = board();
  const { stateDir } = served.settings;
  saveLedger(stateDir, withDescent(loadLedger(stateDir), "NBF-1", { line: ["NBF-9"], title: "A find", at: 1, parked: false }));
  await served.api("GET", "/api/tickets", { body: {} });
  const [status] = await served.api("POST", "/api/queue", { body: { keys: ["NBF-1"], model: "sonnet", effort: "high", by: "operator" } }) as [number, unknown];
  assert.equal(status, 200);
  const queued = logOf(served.store.get(), "NBF-1").find(({ kind }) => kind === "queued");
  assert.deepEqual(queued?.kind === "queued" && { by: queued.by, reason: queued.reason, finding: queued.finding }, { by: "board", reason: "operator", finding: true });
});

test("HEY-410: a scheduled sweep does not run on a stopping board", async () => {
  const calls: string[] = [];
  const swept = (name: string) => () => { calls.push(name); };
  const scheduled: Settled[] = [];
  startFeedbackSweeps({ watchFeedback: swept("watchFeedback"), releaseReviewers: swept("releaseReviewers"), retargetStacked: swept("retargetStacked"), rebaseStacked: async () => {}, reviewNewHeads: swept("reviewNewHeads") },
    (run) => { scheduled.push(run); });
  await duringBoardStop(() => { for (const run of scheduled) run(); });
  assert.deepEqual(calls, []);
});

test("HEY-443: the stalled reviewers' pass runs every 15 seconds, which leaves room to see to an ended turn within a minute", () => {
  const scheduled: ScheduledSweep[] = [];
  const looked: string[] = [];
  startFeedbackSweeps({ watchFeedback: () => {}, releaseReviewers: () => {}, retargetStacked: () => {}, rebaseStacked: async () => {}, reviewNewHeads: () => {}, recoverStalledReviewers: () => { looked.push("looked"); } },
    (run, ms) => { scheduled.push({ run, ms }); });
  scheduled.find(({ ms }) => ms === STALL_LOOK_MS)?.run();
  assert.deepEqual([STALL_LOOK_MS, looked], [15_000, ["looked"]]);
});

test("HEY-443: the stalled reviewers' cadence has its own override, so ATOMAUT_FEEDBACK_MS does not silently apply to it", () => {
  assert.deepEqual([overrideOf(STALL_LOOK_MS), overrideOf(REVIEW_START_MS), overrideOf(FEEDBACK_MS)], ["STALL_LOOK_MS", "REVIEW_START_MS", "FEEDBACK_MS"]);
});
