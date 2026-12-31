/**
 * The host's own programs are named in protected-paths.json, where the hook refuses a worker's write to them.
 * The transcript of a session is found by its session id, not by the project folder it is filed under.
 * A worker mid-turn can wait on a prompt while its pane quotes the trust dialog for its own folder, which a restarted pool could misread.
 * Herdr has a service, and a machine without one spawns the server directly, so the session's server is started with no systemd-run.
 * The stop hook judges an outcome file stale by its time, so a file written before the run parked is refused at a stop.
 * A test holding a blockers read must not wait with `settled()`, since that waits for this very read.
 * The runs a tick starts are listed working, so the extra passes it takes to start them do not read them as gone.
 * The tracker read is what re-reads a waiting run's blockers, so a branch's push is seen on the next read, as on the server's cadence.
 * A pane that cannot be read leaves the idle clock to decide alone: with a shell shown on it the run would be waiting.
 * The stop hook records the question a Grill turn ended with, beside the outcome file the agent did not write.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import { latestOutcomes, outcomesPath, readOutcomes } from "../../outcomes/outcome-record.ts";
import { releasingAfter, untilOnly } from "../../pool-settle/pool-settled-fixture.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { batchTracker } from "../fixtures/plan-and-ci-fixture/batch-with-questions.test.support.ts";
import { endedOn, plannedBatch, settled, setup, withStderrCaptured } from "../fixtures/run-setup-fixture.test.support.ts";
import { source } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { BATCH, BATCH_PLANNER, PLANNER, put } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { spendFreshPlanner } from "../fixtures/run-setup-fixture/queue-store.test.support.ts";
import { turnLine, writeTranscript } from "../fixtures/run-setup-fixture/transcript.test.support.ts";
import { stateTracker } from "../fixtures/tracker-and-writer-fixture/state-tracker.test.support.ts";
import type { DenyRule } from "../index.types.ts";
import { batchDirectory, batchFolder, herdrName, ticketDirectory } from "../pool.ts";

/**
 * A run that asked a person a question and parked, on a machine that moves its ticket to In Progress; its workspace is closed and a retry is queued.
 * @param tracker the tracker the run is read through
 */
async function retriedParked(tracker: TicketSource) {
  const parked = await endedOn({ kind: "needs-human", reason: "which colour?" }, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: tracker } });
  await parked.pool.close("NBF-1");
  parked.store.set(retry(parked.store.get(), "NBF-1", { now: 200 }));
  return parked;
}

/** Starts NBF-1 on a machine whose working state is In Progress, on `tracker`, with the board's log captured and the move settled. */
async function startingOn(tracker: TicketSource) {
  const { value: made, written } = await withStderrCaptured(async () => {
    const run = setup({ max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, source: tracker });
    await run.pool.tick();
    await settled();
    return run;
  });
  return { ...made, written };
}

/** A tracker that records each ticket it is asked to move as work starts, answering with `note`, or failing with `failure`. */
function startTracker(note: string | null = null, failure: string | null = null) {
  const moved: string[] = [];
  const tracker: TicketSource = { ...source, moveToWorkingState: async (key, state) => {
    moved.push(`${key} ${state}`);
    if (failure !== null) throw new Error(failure);
    return { moved: note === null ? { from: "Todo", to: state } : null, note };
  } };
  return { tracker, moved };
}

test("a ticket moves to the working state as its worker starts, and a planning run moves nothing", async () => {
  const { tracker, moved } = startTracker();
  const { pool } = setup({ max: 2, keys: ["NBF-1", "NBF-2"], tickets: { ...PLANNER, workingState: "In Progress" }, source: tracker, planFirst: ["NBF-2"] });
  await pool.tick();
  await settled();
  assert.deepEqual(moved, ["NBF-1 In Progress"]);
});

test("a machine that names no working state moves nothing", async () => {
  const { tracker, moved } = startTracker();
  const { pool } = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: tracker });
  await pool.tick();
  await settled();
  assert.deepEqual(moved, []);
});

test("a move the tracker refuses, or one its team has no state for, goes to the board's log, and the run carries on", async () => {
  await eachCaseAsync(([
    ["NBF-1's team has no state named In Progress, so it stays in Todo", null, "ticket:serve: NBF-1's team has no state named In Progress, so it stays in Todo\n"],
    [null, "Linear answered 500", "ticket:serve: NBF-1 could not be moved to In Progress: Linear answered 500 error=tracker-write-failed ticket=NBF-1\n"],
  ] as const), async ([note, failure, line]) => {
    const { tracker } = startTracker(note, failure);
    const { entry, written } = await startingOn(tracker);
    assert.equal(entry("NBF-1").phase, "running");
    assert.ok(written.includes(line), line);
  });
});

test("a tracker that throws before it answers the move cannot stop the run, and one that cannot move tickets is not asked", async () => {
  const throwing: TicketSource = { ...source, moveToWorkingState: () => { throw new Error("not ready"); } };
  const { entry, written } = await startingOn(throwing);
  assert.equal(entry("NBF-1").phase, "running");
  assert.ok(written.includes("ticket:serve: NBF-1 could not be moved to In Progress: not ready error=tracker-write-failed ticket=NBF-1\n"));
  const plain = setup({ max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" } });
  await plain.pool.tick();
  assert.equal(plain.entry("NBF-1").phase, "running", "a source without the move starts the run as before");
});

test("a run that is stopped puts its ticket back in the state the board moved it out of", async () => {
  const { tracker, current } = stateTracker();
  const { pool, entry } = setup({ max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, source: tracker });
  await pool.tick();
  await settled();
  assert.equal(current.get("NBF-1"), "In Progress");
  pool.stop("NBF-1");
  await settled();
  assert.deepEqual([current.get("NBF-1"), entry("NBF-1").movedFrom], ["Todo", undefined]);
});

test("a run a restart crashes puts its ticket back at the next tracker refresh, not before", async () => {
  const { tracker, current } = stateTracker();
  const { pool, status, entry, restart, store } = setup({ max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, source: tracker });
  await pool.tick();
  await settled();
  store.set(replace(store.get(), "NBF-1", (entry) => ({ ...entry, lostInRestart: { at: 1 }, fallbacks: ["failed-retry"] })));
  status.delete(herdrName("NBF-1"));
  const restarted = restart();
  await restarted.reconcile();
  await settled();
  assert.equal(entry("NBF-1").outcome?.kind, "crashed");
  assert.equal(current.get("NBF-1"), "In Progress", "nothing is put back until the tracker is asked again");
  await restarted.refreshTracker();
  assert.deepEqual([current.get("NBF-1"), entry("NBF-1").movedFrom], ["Todo", undefined]);
});

test("a run that checked its ticket puts the ticket back at once", async () => {
  const { tracker, current } = stateTracker();
  const { entry } = await endedOn({ kind: "checked", reason: "nothing to change" }, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: tracker } });
  await settled();
  assert.deepEqual([current.get("NBF-1"), entry("NBF-1").movedFrom], ["Todo", undefined]);
});

test("a run that hands its ticket back keeps the ticket In Progress while it is parked, and Dismiss puts it back and takes the run off", async () => {
  await eachCaseAsync(([{ kind: "needs-human", reason: "which colour?" }, { kind: "wrong-repo", where: "netbox" }, null]), async (outcome) => {
    const { tracker, current } = stateTracker();
    const parked = await endedOn(outcome, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: tracker } });
    await settled();
    assert.equal(current.get("NBF-1"), "In Progress", `POSITIVE CONTROL: parked while ${JSON.stringify(outcome)}`);
    await parked.pool.dismiss("NBF-1");
    assert.deepEqual([current.get("NBF-1"), parked.store.get().entries], ["Todo", []], JSON.stringify(outcome));
  });
});

test("a parked run that is closed keeps its ticket In Progress, and a refresh does not put it back: the run is still on the board", async () => {
  const { tracker, current } = stateTracker();
  const parked = await endedOn({ kind: "needs-human", reason: "which colour?" }, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: tracker } });
  await parked.pool.close("NBF-1");
  await parked.pool.refreshTracker();
  assert.deepEqual([current.get("NBF-1"), parked.entry("NBF-1").phase, parked.entry("NBF-1").movedFrom?.from], ["In Progress", "finished", "Todo"]);
});

test("removing a queued retry that carries the record puts its ticket back, and the retry carries the record from the parked run", async () => {
  const { tracker, current } = stateTracker();
  const parked = await retriedParked(tracker);
  assert.deepEqual([parked.entry("NBF-1").phase, parked.entry("NBF-1").movedFrom], ["queued", { from: "Todo", to: "In Progress" }]);
  await parked.pool.remove("NBF-1");
  assert.deepEqual([current.get("NBF-1"), parked.store.get().entries], ["Todo", []]);
});

test("removing a queued review round restores nothing, even where it still holds the record of its run", async () => {
  const { tracker, current } = stateTracker();
  const made = await endedOn({ kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/x/pull/2" }] }, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: tracker } });
  const run = made.entry("NBF-1");
  made.store.set({ ...made.store.get(), entries: [{ ...run, phase: "queued", outcome: undefined, review: [{ repo: "nbl-ui-netbox", url: "https://github.com/x/pull/2" }] }] });
  await made.pool.remove("NBF-1");
  assert.deepEqual([current.get("NBF-1"), made.store.get().entries], ["In Progress", []]);
});

test("a run that opened a pull request keeps its ticket where it is when it is dismissed: the tracker's integration owns the state from there", async () => {
  const { tracker, current } = stateTracker();
  const made = await endedOn({ kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/x/pull/2" }] }, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: tracker } });
  await settled();
  assert.equal(current.get("NBF-1"), "In Progress");
  await made.pool.dismiss("NBF-1");
  assert.deepEqual([current.get("NBF-1"), made.store.get().entries], ["In Progress", []]);
});

test("a person who moved the ticket since the run started keeps it where they put it: the board leaves it alone and clears its record", async () => {
  const stopped = stateTracker();
  const run = setup({ max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, source: stopped.tracker });
  await run.pool.tick();
  await settled();
  stopped.current.set("NBF-1", "Done");
  run.pool.stop("NBF-1");
  await settled();
  assert.deepEqual([stopped.current.get("NBF-1"), run.entry("NBF-1").movedFrom], ["Done", undefined]);

  const parked = stateTracker();
  const made = await endedOn({ kind: "needs-human", reason: "which colour?" }, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: parked.tracker } });
  parked.current.set("NBF-1", "In Review");
  await made.pool.dismiss("NBF-1");
  assert.deepEqual([parked.current.get("NBF-1"), made.store.get().entries], ["In Review", []]);
});

test("a restore the tracker refuses is logged at the run's end and kept, the next refresh puts the ticket back, and Dismiss throws and keeps the run", async () => {
  const { tracker, current, control } = stateTracker();
  control.refuseRestore = "Linear answered 500";
  const { value: made, written } = await withStderrCaptured(async () => {
    const ended = await endedOn({ kind: "checked", reason: "nothing to change" }, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: tracker } });
    await settled();
    return ended;
  });
  assert.ok(written.includes("ticket:serve: NBF-1 could not be put back to Todo: Linear answered 500\n"), written.join(""));
  assert.equal(made.entry("NBF-1").movedFrom?.from, "Todo", "the record is kept for the next try");
  control.refuseRestore = null;
  await made.pool.refreshTracker();
  assert.deepEqual([current.get("NBF-1"), made.entry("NBF-1").movedFrom], ["Todo", undefined]);

  const refused = stateTracker();
  const parked = await endedOn({ kind: "needs-human", reason: "which colour?" }, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: refused.tracker } });
  refused.control.refuseRestore = "Linear answered 500";
  await assert.rejects(parked.pool.dismiss("NBF-1"), /NBF-1 could not be put back to Todo: Linear answered 500/);
  assert.deepEqual([parked.entry("NBF-1").phase, parked.entry("NBF-1").workspace], ["finished", "w1"], "the run stays on the board, parked and answerable");
  assert.equal(closes(parked.fakeHerdr, "w1"), 0, "its workspace is not closed for a restore that did not happen");
  refused.control.refuseRestore = null;
  await parked.pool.dismiss("NBF-1");
  assert.deepEqual([refused.current.get("NBF-1"), parked.store.get().entries], ["Todo", []]);
});

test("Remove of a queued retry whose ticket the tracker refuses to put back throws, and the run stays queued", async () => {
  const { tracker, control } = stateTracker();
  const parked = await retriedParked(tracker);
  control.refuseRestore = "Linear answered 500";
  await assert.rejects(parked.pool.remove("NBF-1"), /NBF-1 could not be put back to Todo: Linear answered 500/);
  assert.equal(parked.entry("NBF-1").phase, "queued");
});

test("no tick starts a queued run while Remove puts its ticket back, so the run Remove takes off is the one that was queued", async () => {
  const { tracker, current, control } = stateTracker();
  const parked = await retriedParked(tracker);
  const starts = () => parked.fakeHerdr.calls.filter((arguments_) => arguments_.includes("start")).length;
  const before = starts();
  const held: PromiseWithResolvers<void> = Promise.withResolvers();
  control.hold = held.promise;
  const removing = parked.pool.remove("NBF-1");
  await settled();
  await parked.pool.tick();
  assert.equal(starts(), before, "the queued run is not started while its ticket is being put back");
  control.hold = null;
  held.resolve();
  await removing;
  assert.deepEqual([current.get("NBF-1"), parked.store.get().entries], ["Todo", []]);
});

test("a retried run that finds its ticket already started keeps the record its first run made", async () => {
  const { tracker, current } = stateTracker();
  const parked = await retriedParked(tracker);
  await parked.pool.tick();
  await settled();
  assert.deepEqual([parked.entry("NBF-1").phase, current.get("NBF-1"), parked.entry("NBF-1").movedFrom], ["running", "In Progress", { from: "Todo", to: "In Progress" }]);
});

test("a restore that comes before the move has resolved waits for it, and puts the ticket back only after it", async () => {
  const calls: string[] = [];
  const states = new Map([["NBF-1", "Todo"]]);
  const gate: PromiseWithResolvers<void> = Promise.withResolvers();
  const tracker: TicketSource = { ...source,
    moveToWorkingState: async (key, state) => {
      await gate.promise;
      calls.push(`move ${state}`);
      states.set(key, state);
      return { moved: { from: "Todo", to: state }, note: null };
    },
    restoreState: async (key, move) => {
      calls.push(`restore ${move.from}`);
      if (states.get(key) === move.to) states.set(key, move.from);
      return null;
    } };
  const { pool, entry } = setup({ max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, source: tracker });
  await pool.tick();
  pool.stop("NBF-1");
  await releasingAfter(gate.resolve, async () => {
    await untilOnly(pool, "the restore of its ticket", "to its working state");
    assert.deepEqual(calls, [], "the restore waits while the move is still on its way");
  });
  await settled();
  assert.deepEqual([calls, states.get("NBF-1"), entry("NBF-1").movedFrom], [["move In Progress", "restore Todo"], "Todo", undefined]);
});

test("the tickets queued together are planned by one run in one slot: each shows Planning on the run's workspace and pane, and one agent starts", async () => {
  const { tracker } = batchTracker({ ...source, download: async (t, directory) => [join(directory, `attachment-1-${t.key}.png`)] });
  const { pool, fakeHerdr, entry, settings, store } = setup({ max: 2, keys: ["NBF-1", "NBF-2", "NBF-3", "NBF-4"], tickets: BATCH_PLANNER, source: tracker, planFirst: ["NBF-1", "NBF-2", "NBF-3"], batch: true });
  await pool.tick();
  const shared = entry("NBF-1").workspace;
  for (const key of ["NBF-1", "NBF-2", "NBF-3"]) {
    assert.deepEqual([entry(key).phase, entry(key).workspace, entry(key).pane, runStatus(entry(key), store.get().entries)], ["running", shared, `${shared}:p1`, "planning"], key);
  }
  assert.equal(entry("NBF-4").phase, "running", "the batch held one of the two slots, so NBF-4 took the other");
  assert.ok(entry("NBF-4").workspace !== undefined && entry("NBF-4").workspace !== shared, "in a workspace of its own");
  const starts = fakeHerdr.calls.filter((arguments_) => arguments_.includes("start"));
  assert.equal(starts.length, 2);
  const batchStart = starts.find((arguments_) => arguments_.includes(herdrName(BATCH)));
  assert.ok(batchStart !== undefined, "the batch's run is named after the batch, not one of its tickets");
  const directory = batchDirectory(settings, BATCH);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /^# Plan 3 tickets together: NBF-1, NBF-2, NBF-3\n/);
  assert.ok(brief.includes(`Run the planner with: unattended: plan NBF-1, NBF-2, NBF-3 into ${join(directory, "plan")}`));
  const attachment = join(ticketDirectory(settings, "NBF-2"), "attachment-1-NBF-2.png");
  assert.ok(brief.includes(attachment), "each ticket's files are downloaded into its own folder, as a run of its own has them");
  const tail = batchStart.slice(batchStart.indexOf("--") + 1);
  assert.equal(tail[0], `Read ${directory}/brief.md and follow it.`);
  assert.deepEqual([tail[tail.indexOf("--model") + 1], tail[tail.indexOf("--effort") + 1]], ["opus", "max"], "the planning model and effort");
  const settingsFile = readFileSync(join(batchFolder(settings, BATCH), ".claude", "settings.local.json"), "utf8");
  const written = JSON.parse(settingsFile);
  assert.ok(written.hooks.Stop[0].hooks[0].args.includes(directory), "the stop hook reads the run's outcome file, in the batch's folder");
  const deny = JSON.parse(readFileSync(join(directory, "deny.json"), "utf8")) as DenyRule[];
  assert.ok(deny.some(({ pattern }) => new RegExp(pattern).test("git commit -m plan")), "the planning refusals hold for a batch too");
  const create = present(fakeHerdr.calls.find((arguments_) => arguments_.includes("create") && arguments_.includes(herdrName(BATCH))), "the herdr call creating the batch run");
  assert.equal(create.some((argument) => argument.startsWith("ATOMAUT_TICKET=")), false, "a batch's run has no one ticket to make a worktree for");
});

test("a batch's planned outcome attaches each ticket's plan, hands back the one it asked about and the one it wrote nothing for, and records the order as blockers", async () => {
  const { tracker, attached, relations } = batchTracker();
  const keys = ["NBF-1", "NBF-2", "NBF-3", "NBF-4", "NBF-5"];
  const { pool, fakeHerdr, status, entry, settings, store } = setup({ max: 1, keys, tickets: BATCH_PLANNER, source: tracker, planFirst: keys, batch: true, now: Date.now });
  await pool.tick();
  spendFreshPlanner(store);
  const plan = join(batchDirectory(settings, BATCH), "plan");
  put(join(plan, "NBF-1", "NBF-1-0001-plan-libs.md"), "# Libs\n");
  put(join(plan, "NBF-2", "NBF-2-0001-plan-netbox.md"), "# Netbox\n");
  put(join(plan, "NBF-3", "QUESTION.md"), `\nWhich of the two layouts does the design mean? ${"x".repeat(600)}`);
  mkdirSync(join(plan, "NBF-4"));
  put(join(plan, "order.json"), JSON.stringify({ "NBF-1": { repo: "nbl-ui-platform-libs", after: [] }, "NBF-2": { repo: "nbl-ui-netbox", after: ["NBF-1"] },
    "NBF-3": { repo: null, after: [] }, "NBF-4": { repo: null, after: [] } }));
  writeFileSync(join(batchDirectory(settings, BATCH), "outcome.json"), JSON.stringify({ kind: "planned" }));
  status.set(herdrName(BATCH), "idle");
  await pool.tick();
  await settled();
  assert.deepEqual(attached, ["NBF-1", "NBF-2"]);
  assert.deepEqual([...relations], [["NBF-2", ["NBF-1"]]], "NBF-1 blocks NBF-2, as the order said");
  assert.equal(fakeHerdr.calls.some((arguments_) => arguments_.includes("close") && arguments_.includes("w1")), false, "the run's workspace stays open: it asked a person, who answers it there (A11-171)");
  assert.deepEqual(["NBF-3", "NBF-4", "NBF-5"].map((key) => [entry(key).phase, entry(key).workspace, entry(key).pane, entry(key).batch, isParked(entry(key))]),
    [3, 4, 5].map(() => ["finished", "w1", "w1:p1", BATCH, true]), "the tickets it handed back are parked on the run's one pane");
  const asked = entry("NBF-3").outcome;
  assert.equal(asked?.kind, "needs-human");
  const reason = asked?.kind === "needs-human" ? asked.reason : "";
  assert.ok(reason.startsWith("Off the escalation list: the planner needs a person: Which of the two layouts does the design mean? x"), reason);
  assert.equal(reason.length, "Off the escalation list: the planner needs a person: ".length + 500, "the question's first 500 characters");
  for (const key of ["NBF-4", "NBF-5"]) {
    const empty = entry(key).outcome;
    assert.match(empty?.kind === "needs-human" ? empty.reason : "", new RegExp(String.raw`the planning run wrote nothing for ${key}: no plan and no QUESTION\.md`), "an empty folder, or none");
  }
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => [entry(key).phase, entry(key).plan, entry(key).planned, entry(key).plannedRepo, entry(key).batch]),
    [["running", undefined, true, "nbl-ui-platform-libs", undefined], ["queued", undefined, true, "nbl-ui-netbox", undefined]]);
  assert.equal(entry("NBF-1").phase, "running", "the attach asked for a pass, which read the blockers again and started NBF-1 at once");
  assert.deepEqual([entry("NBF-2").blockers?.map((b) => b.key), runStatus(entry("NBF-2"), store.get().entries)], [["NBF-1"], "blocked"], "NBF-2 waits on NBF-1, as Linear now says");
});

test("a batch planning run's outcome records carry each ticket a share of its tokens, and the shares add up to the run's (A11-430)", async () => {
  const { tracker } = batchTracker();
  const keys = ["NBF-1", "NBF-2", "NBF-3"];
  const { settings } = await plannedBatch(tracker, (plan, { entry, fakeHerdr, root }) => {
    for (const key of keys) put(join(plan, key, `${key}-0001-plan-x.md`), "# X\n");
    fakeHerdr.extra.push({ workspace_id: entry("NBF-1").workspace ?? "", label: "planner", name: null, session: "session-planner", status: "idle" });
    writeTranscript(root, "session-planner", [turnLine("m1", 50, { input_tokens: 10, cache_read_input_tokens: 101, output_tokens: 7 })]);
  }, keys);
  const records = latestOutcomes(readOutcomes(outcomesPath(settings.stateDir)));
  assert.deepEqual(records.map(({ ticket, batch, final }) => [ticket, batch?.share, batch?.of, final]), [["NBF-1", 1, 3, "planned"], ["NBF-2", 2, 3, "planned"], ["NBF-3", 3, 3, "planned"]]);
  const shares = records.map(({ tokens }) => tokens["claude-sonnet-5-5"]);
  assert.deepEqual(shares.map((share) => [share?.input, share?.cacheRead, share?.output]), [[4, 34, 3], [3, 34, 2], [3, 33, 2]], "even shares, the remainder one each to the first tickets");
  assert.deepEqual([10, 101, 7], ["input", "cacheRead", "output"].map((field) => shares.reduce((sum, share) => sum + (share?.[field as "input"] ?? 0), 0)), "the shares add up to the run's total");
});

test("an order.json that fails its checks records no blockers and is logged, and the plans are still attached", async () => {
  const { tracker, attached, relations } = batchTracker();
  const { entry, written } = await plannedBatch(tracker, (plan) => {
    put(join(plan, "NBF-1", "NBF-1-0001-plan-a.md"), "# A\n");
    put(join(plan, "NBF-2", "NBF-2-0001-plan-b.md"), "# B\n");
    put(join(plan, "order.json"), JSON.stringify({ "NBF-1": { repo: "a", after: ["NBF-2"] }, "NBF-2": { repo: "b", after: ["NBF-1"] } }));
  });
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => [entry(key).planned, entry(key).plannedRepo]), [[true, undefined], [true, undefined]]);
  assert.deepEqual([attached, [...relations]], [["NBF-1", "NBF-2"], []]);
  assert.ok(written.some((line) => /order\.json was not used, so no order was recorded: its order goes round in a cycle: NBF-1 -> NBF-2 -> NBF-1/.test(line)), written.join(""));
});
