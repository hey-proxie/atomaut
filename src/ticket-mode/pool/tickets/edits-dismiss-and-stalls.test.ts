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
import { existsSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import { BACKGROUND_GONE_MS } from "../../queue/queue-entries-and-outcomes.ts";
import { finishRunning } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { batchTracker } from "../fixtures/plan-and-ci-fixture/batch-with-questions.test.support.ts";
import { agentIs, captureStderr, endedOn, plannedBatch, settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { BATCH, BATCH_PLANNER, PLANNER, put } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { doneRun, doneTracker } from "../fixtures/tracker-and-writer-fixture/state-tracker.test.support.ts";
import { batchDirectory, herdrName, parseOutcome, ticketDirectory } from "../pool.ts";
import type { CallsOf, IdleWorkOptions, KindAndReason } from "./edits-dismiss-and-stalls.types.ts";

/**
 * Reads a text as an outcome, which must be refused as needs-human with a reason matching the problem, and propose nothing.
 * @param text the outcome text the run wrote
 * @param problem what the refused reason must match
 */
function assertRefused(text: string, problem: RegExp): void {
  const read = parseOutcome(text);
  assert.equal(read.kind, "needs-human", text);
  assert.match(read.kind === "needs-human" ? read.reason : "", problem);
  assert.equal("edit" in read, false, "nothing is proposed from it");
}

test("A11-91: an edit that is not one the board can apply parks the run as needs-human naming the problem, and proposes nothing", () => {
  const LONGEST_TITLE = 255;
  const LONGEST_DESCRIPTION = 60_000;
  const titled = (title: string) => JSON.stringify({ kind: "checked", reason: "r", edit: { title, why: "w" } });
  const cases: [string, RegExp][] = [
    [JSON.stringify({ kind: "checked", reason: "r", edit: { why: "w" } }), /neither a title nor a description/],
    [JSON.stringify({ kind: "checked", reason: "r", edit: { title: "t" } }), /has no why/],
    [titled("two\nlines"), /not one line of 1 to 255 characters/],
    [titled("x".repeat(LONGEST_TITLE + 1)), /not one line of 1 to 255 characters/],
    [JSON.stringify({ kind: "needs-human", reason: "q", edit: { description: "x".repeat(LONGEST_DESCRIPTION + 1), why: "w" } }), /more than 60,000 characters/],
    [JSON.stringify({ kind: "done", reason: "r", evidence: ["e"], edit: "a sentence" }), /is not an object/],
  ];
  for (const [text, problem] of cases) assertRefused(text, problem);
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "needs-human", reason: "q", edit: { description: "", why: "blank it" } })), { kind: "needs-human", reason: "Off the escalation list: q", edit: { description: "", why: "blank it" } }, "an empty description is a proposal too");
});

test("A11-91: Apply writes the proposed title to the ticket and drops the proposal, and refuses, keeping it, once the ticket has changed since", async () => {
  const made = doneTracker("Wrong title");
  const { pool, entry } = await doneRun({ kind: "checked", reason: "nothing to change", edit: { title: "Right title", why: "w" } }, made);
  await settled();
  made.control.title = "Edited by a person";
  await assert.rejects(pool.applyEdit("NBF-1"), /the ticket changed since the worker proposed this: NBF-1 is not written, and the proposal stays/);
  assert.equal(entry("NBF-1").outcome && "edit" in present(entry("NBF-1").outcome, "the outcome of NBF-1") ? "kept" : "dropped", "kept");
  assert.deepEqual(made.calls, [], "nothing was written");
  made.control.title = "Wrong title";
  await pool.applyEdit("NBF-1");
  assert.deepEqual(made.calls.at(-1), { op: "updateTicketText", args: ["NBF-1", { title: "Right title" }] }, "only the title the worker proposed");
  assert.equal(made.control.title, "Right title");
  assert.equal(entry("NBF-1").outcome && "edit" in present(entry("NBF-1").outcome, "the outcome of NBF-1") ? "kept" : "dropped", "dropped");
  assert.equal(entry("NBF-1").outcome?.kind, "checked", "the run's outcome stands");
  await assert.rejects(pool.applyEdit("NBF-1"), /has no proposed edit to apply/);
});

test("A11-91: Discard drops the proposal and writes nothing; a run with no proposal refuses it", async () => {
  const made = doneTracker();
  const { pool, entry } = await doneRun({ kind: "needs-human", reason: "which title?", edit: { title: "New", why: "w" } }, made);
  await settled();
  pool.discardEdit("NBF-1");
  assert.equal(entry("NBF-1").outcome && "edit" in present(entry("NBF-1").outcome, "the outcome of NBF-1") ? "kept" : "dropped", "dropped");
  assert.equal(entry("NBF-1").outcome?.kind, "needs-human", "the worker's question stands");
  assert.deepEqual(made.calls, []);
  assert.throws(() => pool.discardEdit("NBF-1"), /has no proposed edit to discard/);
});

test("A11-91: a parked run whose worker rewrites the same outcome, with its proposed edit, has written no new outcome, so it is not resumed", async () => {
  const outcome = { kind: "needs-human", reason: "which title?", edit: { title: "Right title", why: "the title is wrong" } };
  const made = await endedOn(outcome, { max: 1, keys: ["NBF-1"], tickets: {}, options: { source: doneTracker().tracker } });
  await settled();
  const directory = ticketDirectory(made.settings, "NBF-1");
  writeFileSync(join(directory, "stop-refusals"), "2");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify(outcome));
  await made.pool.tick();
  await settled();
  assert.equal(made.entry("NBF-1").phase, "finished", "the same outcome is not a new one");
  assert.ok(existsSync(join(directory, "stop-refusals")), "so the stop count is not cleared by a resume");
});

test("A11-91: a proposed edit a planning run cannot take keeps the worker's own reason, and says why it is refused", async () => {
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: doneTracker().tracker, planFirst: ["NBF-1"] });
  await finishRunning(made, { kind: "checked", reason: "the toast already shows", edit: { title: "t", why: "w" } }, { spent: true });
  const read = made.entry("NBF-1").outcome as KindAndReason;
  assert.equal(read.kind, "needs-human");
  assert.match(read.reason, /^the toast already shows \(the worker proposed an edit to NBF-1's text from a planning run, which the board does not take\)$/);
});

test("Dismiss takes a finished run off the board, closing its workspace when it is still open, and keeps the run's files", async () => {
  const parked = await endedOn({ kind: "needs-human", reason: "which colour?" });
  await parked.pool.dismiss("NBF-1");
  assert.deepEqual(parked.fakeHerdr.calls.at(-1), ["--session", "tickets", "workspace", "close", "w1"], "its open workspace is closed first");
  assert.deepEqual(parked.store.get().entries, [], "and the run is gone from the board");
  const closed = await endedOn({ kind: "checked", reason: "nothing to change" });
  const calls = closed.fakeHerdr.calls.length;
  await closed.pool.dismiss("NBF-1");
  assert.equal(closed.fakeHerdr.calls.length, calls, "a run whose workspace is closed already asks nothing of herdr");
  assert.deepEqual(closed.store.get().entries, []);
  const outcomePath = join(ticketDirectory(closed.settings, "NBF-1"), "outcome.json");
  assert.ok(existsSync(outcomePath), "the run's files stay: only the board's record goes");
});

test("Dismiss is refused for a queued or live run, and a refused close leaves a parked run on the board, parked", async () => {
  const { pool, entry, fakeHerdr } = setup({ max: 1, keys: ["NBF-1", "NBF-2"] });
  await pool.tick();
  await assert.rejects(pool.dismiss("NBF-1"), /NBF-1 is still running: Stop it first/);
  await assert.rejects(pool.dismiss("NBF-2"), /NBF-2 is queued, not finished: Remove takes it off the queue/);
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["running", "queued"]);
  assert.equal(closes(fakeHerdr, "w1"), 0, "a live run's workspace is Stop's to close");
  const parked = await endedOn({ kind: "needs-human", reason: "which colour?" });
  parked.fakeHerdr.refused.add("close");
  await assert.rejects(parked.pool.dismiss("NBF-1"), /herdr could not close NBF-1's workspace/);
  assert.deepEqual([parked.entry("NBF-1").phase, parked.entry("NBF-1").workspace], ["finished", "w1"]);
});

test("Dismissing one ticket of a parked batch closes the batch's one workspace, unparks the rest, and takes only that ticket off", async () => {
  const { tracker } = batchTracker();
  const { pool, status, entry, settings, fakeHerdr, store } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: tracker, planFirst: ["NBF-1", "NBF-2"], batch: true });
  await pool.tick();
  writeFileSync(join(batchDirectory(settings, BATCH), "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "which design?" }));
  status.set(herdrName(BATCH), "idle");
  await pool.tick();
  await pool.dismiss("NBF-1");
  assert.deepEqual(store.get().entries.map((storeEntry) => storeEntry.ticket.key), ["NBF-2"]);
  assert.deepEqual([entry("NBF-2").workspace, entry("NBF-2").outcome?.kind], [undefined, "needs-human"]);
  assert.equal(closes(fakeHerdr, "w1"), 1);
});

test("A11-70: a batch ticket placed in a repository that is no clone is given none and handed to a person by name, and the rest of its order stands", async () => {
  const { tracker, attached, relations } = batchTracker();
  const ran = await plannedBatch(tracker, (plan) => {
    put(join(plan, "NBF-1", "NBF-1-0001-plan-a.md"), "# A\n");
    put(join(plan, "NBF-2", "NBF-2-0001-plan-b.md"), "# B\n");
    put(join(plan, "order.json"), JSON.stringify({ "NBF-1": { repo: "nbl-ui-netbox", after: [] }, "NBF-2": { repo: "a11y-witness", after: ["NBF-1"] } }));
  });
  assert.deepEqual([attached, [...relations]], [["NBF-1", "NBF-2"], [["NBF-2", ["NBF-1"]]]], "both plans are attached, and the wait is recorded");
  assert.deepEqual([ran.entry("NBF-1").phase, ran.entry("NBF-1").plannedRepo], ["running", "nbl-ui-netbox"], "a known repository is kept");
  const refused = ran.entry("NBF-2");
  assert.deepEqual([refused.phase, refused.plannedRepo, refused.planned, refused.plan], ["finished", undefined, true, undefined], "never stored, and planned");
  const reason = refused.outcome?.kind === "needs-human" ? refused.outcome.reason : "";
  for (const part of ["`a11y-witness`", "not one of this machine's clones (`nbl-ui-netbox`, `nbl-ui-platform-libs`)", "Retry"]) assert.ok(reason.includes(part), reason);
  ran.store.set(retry(ran.store.get(), "NBF-2", { now: 99 }));
  assert.deepEqual([ran.entry("NBF-2").phase, ran.entry("NBF-2").plan, ran.entry("NBF-2").planned], ["queued", undefined, true], "Retry works it, without planning it again");
});

test("A11-80: a working outcome is read with its reason and does not end the run: it stays In progress, holds its slot and is watched", async () => {
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "working", reason: "the roll is still running" })), { kind: "working", reason: "the roll is still running" });
  const { pool, status, entry, settings, fakeHerdr } = await endedOn({ kind: "working", reason: "the roll is still running" }, { max: 1, keys: ["NBF-1", "NBF-2"] });
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").outcome, entry("NBF-1").working?.reason], ["running", undefined, "the roll is still running"]);
  assert.equal(runStatus(entry("NBF-1")), "working", "In progress, not Needs you");
  assert.deepEqual([entry("NBF-1").workspace, closes(fakeHerdr, "w1")], ["w1", 0], "its workspace stays, as a live run's");
  assert.equal(entry("NBF-2").phase, "queued", "it still holds the one slot");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running", "reading the same file again ends nothing");
  await agentIs({ pool, status }, herdrName("NBF-1"), "working");
  assert.equal(entry("NBF-1").phase, "running", "its Monitor woke it");
  const prs = [{ repo: "nbl-ui-netbox", url: "https://github.com/o/nbl-ui-netbox/pull/7" }];
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs }));
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").outcome, entry("NBF-1").working], ["finished", { kind: "draft-pr", prs }, undefined], "the later outcome replaces the note");
  assert.equal(entry("NBF-2").phase, "running", "and the slot it freed is filled");
});

test("A11-80: a working run idle with no newer outcome for tickets.stallMinutes is marked stalled, once, and is neither ended nor prompted", async () => {
  let clock = 100;
  const { pool, status, entry, settings, fakeHerdr } = setup({ max: 1, keys: ["NBF-1"], tickets: { stallMinutes: 30 }, now: () => clock });
  fakeHerdr.refused.add("read");
  await pool.tick();
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  await endWith({ pool, status }, { dir: ticketDirectory(settings, "NBF-1"), name: herdrName("NBF-1"), outcome: { kind: "working", reason: "the roll is still running" } });
  clock += 30 * 60_000 - 1;
  await pool.tick();
  assert.equal(entry("NBF-1").working?.stalled, undefined, "not before the stall time");
  const calls = fakeHerdr.calls.length;
  clock += 1;
  const logged = await captureStderr(async () => { await pool.tick(); await pool.tick(); });
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").working?.stalled, entry("NBF-1").working?.reason], ["running", true, "the roll is still running"]);
  assert.equal(runStatus(entry("NBF-1")), "working", "still In progress");
  assert.equal(logged.filter((line) => line.includes("NBF-1 has been idle for 30 minutes or more since it wrote working")).length, 1, "said once");
  assert.equal(fakeHerdr.calls.slice(calls).some((commandArguments) => commandArguments.includes("send-keys") || commandArguments.includes("close")), false, "no key sent and nothing closed");
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  assert.equal(entry("NBF-1").working?.stalled, undefined, "its work woke it: the stall is cleared");
});

/**
 * A pane's bottom lines as Claude Code draws them: its status line counts the background work given (`1 shell, 1 monitor`), or none.
 * @param counts the background work the status line counts, such as `1 shell, 1 monitor`, or empty for none
 */
const PANE = (counts = "") => `❯\n────\n  5h ╸─────── 5%\n  ⏵⏵ bypass permissions on${counts ? ` · ${counts}` : ""}`;
const resumes = (h: CallsOf) => h.calls.filter((commandArguments) => commandArguments.includes("prompt")).length;

/**
 * NBF-1 wrote `working`, and went idle with its pane showing `screen`: the clock moves on with `advance`.
 * The note's time is the file's, so it is put on the test's clock, which the three-hour bound counts from.
 * @param screen the text of the pane the run is idle at
 * @param given the options of this run, each one a field below
 * @param given.refuseRead whether herdr refuses to read the pane
 * @param given.wait the fields the `working` outcome file carries beside its reason
 */
async function idleWithWork(screen: string, { refuseRead = false, wait = {} }: IdleWorkOptions = {}) {
  let clock = 100;
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: { stallMinutes: 30 }, now: () => clock });
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  writeFileSync(join(ticketDirectory(made.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "working", reason: "the roll is still running", ...wait }));
  utimesSync(join(ticketDirectory(made.settings, "NBF-1"), "outcome.json"), new Date(clock), new Date(clock));
  made.status.set(herdrName("NBF-1"), "idle");
  made.screen.text = screen;
  if (refuseRead) made.fakeHerdr.refused.add("read");
  await made.pool.tick();
  return { ...made, advance: (ms: number) => { clock += ms; }, pass: async (ms: number) => { clock += ms; await made.pool.tick(); } };
}

test("A11-85: a working run whose pane shows no background work for BACKGROUND_GONE_MS is marked stalled and prompted once, not before", async () => {
  const { pool, entry, fakeHerdr, advance } = await idleWithWork(PANE());
  advance(BACKGROUND_GONE_MS - 1);
  await pool.tick();
  assert.equal(entry("NBF-1").working?.stalled, undefined, "not before the background time");
  const calls = fakeHerdr.calls.length;
  advance(1);
  const logged = await captureStderr(async () => { await pool.tick(); await pool.tick(); });
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").working?.stalled, entry("NBF-1").working?.stallReason], ["running", true, "background work gone"]);
  assert.equal(runStatus(entry("NBF-1")), "working", "still In progress, not ended");
  assert.deepEqual(fakeHerdr.calls.slice(calls).filter((commandArguments) => commandArguments.includes("prompt")),
    [["--session", "tickets", "agent", "prompt", "w1:p1", "your background work is gone; check it and carry on"]], "prompted once, with the resume text, at its pane (A11-279)");
  assert.equal(logged.filter((line) => line.includes("NBF-1 wrote working with no background work running")).length, 1, "said once");
  assert.equal(fakeHerdr.calls.slice(calls).some((commandArguments) => commandArguments.includes("send-keys") || commandArguments.includes("close")), false, "no key sent and nothing closed");
});

test("A11-85: a pane that shows a shell or a Monitor is not stalled however long the worker sits idle with it", async () => {
  const { pool, entry, fakeHerdr, advance } = await idleWithWork(PANE("1 shell, 1 monitor"));
  advance(BACKGROUND_GONE_MS * 2);
  await pool.tick();
  assert.deepEqual([entry("NBF-1").working?.stalled, entry("NBF-1").working?.resumed], [undefined, undefined]);
  assert.equal(resumes(fakeHerdr), 0, "not prompted");
});

test("A11-236: a run whose pane shows 2 shells is waiting on background work past tickets.stallMinutes: still running, not stalled, and no stall line is logged", async () => {
  const { pool, entry, fakeHerdr, pass } = await idleWithWork(PANE("2 shells"));
  const logged = await captureStderr(async () => { await pass(31 * 60_000); await pass(60_000); });
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").working?.stalled, entry("NBF-1").working?.waiting], ["running", undefined, true]);
  assert.equal(runStatus(entry("NBF-1")), "waiting", "Waiting on its background work, and not In progress (A11-272)");
  assert.equal(logged.filter((line) => line.includes("NBF-1") && line.includes("idle")).length, 0, "no stall line");
  assert.equal(resumes(fakeHerdr), 0, "not prompted");
  await pool.tick();
});

test("A11-236: past the three-hour bound the shells no longer excuse an idle run: the worker is prompted once, and after tickets.stallMinutes more it is stalled once, and the log says it waited past the bound", async () => {
  const { entry, pass, fakeHerdr } = await idleWithWork(PANE("2 shells"), { wait: { waitingOn: "the fleet captures on three boxes" } });
  await pass(3 * 60 * 60_000 - 200_000);
  assert.equal(entry("NBF-1").working?.stalled, undefined, "inside the bound");
  assert.equal(resumes(fakeHerdr), 0, "not prompted inside the bound");
  const promptedLogs = await captureStderr(async () => { await pass(200_000); await pass(60_000); });
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").working?.stalled], ["running", undefined], "at the bound the run is not stalled yet");
  assert.equal(resumes(fakeHerdr), 1, "prompted once at the bound, however many ticks pass");
  assert.match(fakeHerdr.calls.findLast((commandArguments) => commandArguments.includes("prompt"))?.at(-1) ?? "", /^your wait has passed its bound \(\d{4}-\d\d-\d\dT[\d:.]+Z\); check it and carry on$/);
  assert.equal(promptedLogs.filter((line) => line.includes("NBF-1 was prompted once because its wait passed its deadline")).length, 1, "said once");
  const logged = await captureStderr(async () => { await pass(30 * 60_000); await pass(60_000); });
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").working?.stalled], ["running", true]);
  assert.match(entry("NBF-1").working?.stallReason ?? "", /^waited past \d{4}-\d\d-\d\dT[\d:.]+Z on the fleet captures on three boxes$/);
  const lines = logged.filter((line) => line.includes("NBF-1 was waiting on background work"));
  assert.equal(lines.length, 1, "said once");
  assert.ok(lines[0].includes("on the fleet captures on three boxes"), "naming the job");
  assert.equal(resumes(fakeHerdr), 1, "and still prompted only once");
});

test("A11-236: an until in the outcome file is the bound: a run with a named job and no shells is waiting until then, prompted once at it, and stalled naming the job after the grace", async () => {
  const until = new Date(100 + 2 * 60 * 60_000).toISOString();
  const { entry, pass, fakeHerdr } = await idleWithWork(PANE(), { wait: { waitingOn: "the Linux runs", until } });
  await pass(90 * 60_000);
  assert.deepEqual([entry("NBF-1").working?.waiting, entry("NBF-1").working?.stalled], [true, undefined], "inside until, with no shells on the pane");
  await pass(31 * 60_000);
  assert.deepEqual([entry("NBF-1").working?.stalled, entry("NBF-1").working?.woke?.why], [undefined, "late"], "at until: woken, not stalled");
  await pass(30 * 60_000);
  assert.deepEqual([entry("NBF-1").working?.stalled, entry("NBF-1").working?.stallReason], [true, `waited past ${until} on the Linux runs`]);
  assert.equal(fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("prompt") && String(commandArguments.at(-1)).startsWith("your wait has passed its bound")).length, 1, "one late prompt");
});

test("A11-85: a pane that cannot be read leaves the thirty-minute rule to decide alone: no background stall, no prompt", async () => {
  const { pool, entry, fakeHerdr, advance } = await idleWithWork(PANE(), { refuseRead: true });
  advance(BACKGROUND_GONE_MS * 2);
  await pool.tick();
  assert.equal(entry("NBF-1").working?.stalled, undefined, "not stalled by its background work");
  assert.equal(resumes(fakeHerdr), 0, "not prompted");
  advance(30 * 60_000);
  await pool.tick();
  assert.deepEqual([entry("NBF-1").working?.stalled, entry("NBF-1").working?.stallReason], [true, undefined], "the thirty-minute rule stalls it, by idleness");
});

test("A11-85: background work seen again clears the mark, so a later gone is a new one; a second working with nothing running is not prompted again", async () => {
  const { pool, entry, fakeHerdr, screen, advance, settings, pass } = await idleWithWork(PANE());
  advance(BACKGROUND_GONE_MS);
  await pool.tick();
  assert.equal(resumes(fakeHerdr), 1, "the first gone is prompted");
  screen.text = PANE("1 shell");
  await pool.tick();
  assert.deepEqual([entry("NBF-1").working?.stalled, entry("NBF-1").working?.resumed], [undefined, undefined], "seen again: the mark is cleared");
  const outcome = join(ticketDirectory(settings, "NBF-1"), "outcome.json");
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "the second play is running" }));
  const later = new Date(Date.now() + 60_000);
  utimesSync(outcome, later, later);
  screen.text = PANE();
  await pool.tick();
  advance(BACKGROUND_GONE_MS);
  await pool.tick();
  assert.equal(entry("NBF-1").working?.stalled, true, "a fresh working note with nothing running is stalled again");
  assert.equal(resumes(fakeHerdr), 2, "and prompted: the mark was cleared by real work");
  writeFileSync(outcome, JSON.stringify({ kind: "working", reason: "a third play, still nothing running" }));
  utimesSync(outcome, new Date(later.getTime() + 60_000), new Date(later.getTime() + 60_000));
  await pool.tick();
  await pass(BACKGROUND_GONE_MS);
  assert.equal(entry("NBF-1").working?.stalled, true, "stalled again");
  assert.equal(resumes(fakeHerdr), 2, "not prompted again without real work between");
});

test("A11-80: a parked run whose worker, woken between two looks, writes working is live again with that note, not ended", async () => {
  const { pool, entry, settings } = await endedOn({ kind: "needs-human", reason: "which colour?" });
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "working", reason: "rebuilding with the colour the person chose" }));
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").outcome, entry("NBF-1").working?.reason], ["running", undefined, "rebuilding with the colour the person chose"]);
});
