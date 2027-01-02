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
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { withBoardRecord } from "../../decisions/board-records.ts";
import { writerStatus } from "../../queue/queue-entries-and-outcomes.ts";
import { shownWriter } from "../../queue-view/queue-view.ts";
import { DECISIONS_FILE } from "../../run-filing/writer.ts";
import { WRITER_FILE } from "../../worker-files/worker-files.ts";
import { readyPrRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { agentIs, settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { PLANNER } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { endWith, leaveOutcome, withBlockerOn, WRITER, writerSettled, writing } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { trackerOf } from "../fixtures/tracker-and-writer-fixture/board-trackers.test.support.ts";
import { planTracker, sentBackWords } from "../fixtures/tracker-and-writer-fixture/planning-run.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";
import type { PreflightExec } from "../preflight.types.ts";
import type { AskedPulls, CommandAnswer, WrittenTicket } from "./sweep-preflight-and-start-waits.types.ts";

test("A11-106: the sweep asks the code host about the open pull requests of a run stacked on its blocker's branch, and records the note it answers for one it cannot move", async () => {
  const world = ghFor({ 1: feedbackPull() });
  const asked: AskedPulls[] = [];
  const notes: Record<string, string> = {};
  const codeHost: CodeHost = { ...world.codeHost, sweepRetargets: async ({ urls, stacked }) => { asked.push({ urls, stacked: [...stacked] }); return { ...notes }; } };
  const context = await readyPrRun({ ...world, codeHost });
  withBlockerOn(context.store, "NBF-1", "nbf-1-fit");
  await context.pool.retargetStacked();
  assert.deepEqual(asked, [{ urls: [approvedPr.url], stacked: ["nbf-1-fit"] }], "the run's open pull request is asked, with the branch of its blocker it was stacked on");
  assert.equal(context.entry("NBF-1").retargets, undefined, "the host moved it and said nothing, so nothing is recorded on the run");
  const note = `Needs retarget: ${approvedPr.url} still targets nbf-1-fit, whose pull request merged; retarget failed, and atomaut tries again: gh: Resource not accessible by integration (HTTP 403)`;
  notes[approvedPr.url] = note;
  await context.pool.retargetStacked();
  assert.equal(asked.length, 2, "it is asked again on the next sweep");
  assert.deepEqual(context.entry("NBF-1").retargets, { [approvedPr.url]: note }, "the note the code host answered is the run's, and the board shows it");
  Reflect.deleteProperty(notes, approvedPr.url);
  await context.pool.retargetStacked();
  assert.equal(context.entry("NBF-1").retargets, undefined, "once the host says nothing, the note is cleared");
});

test("A11-106: a run that has not finished is not swept, so its pull requests are not asked and its queue is not written", async () => {
  const world = ghFor({ 1: feedbackPull() });
  const asked: unknown[] = [];
  const context = await readyPrRun({ ...world, codeHost: { ...world.codeHost, sweepRetargets: async (sweep) => { asked.push(sweep); return {}; } } });
  withBlockerOn(context.store, "NBF-1", "nbf-1-fit");
  const finished = context.store.get();
  context.store.set({ ...finished, entries: finished.entries.map((entry) => ({ ...entry, phase: "running" })) });
  const before = context.store.get();
  await context.pool.retargetStacked();
  assert.deepEqual(asked, [], "no pull request of a run that is not finished is asked about");
  assert.equal(context.store.get(), before, "and the queue is not written: the same object comes back");
});

/** A host's own condition for starting work (`tickets.preflight`): while a command fails, no ticket run starts, and the board is told why. */
const FAILING_LOGIN = { name: "fontawesome login", run: "check-login", timeoutSeconds: 30 };
const answering = (answers: CommandAnswer[]) => {
  const asked: string[] = [];
  const exec: PreflightExec = async (command) => { asked.push(command); const a = answers[Math.min(asked.length - 1, answers.length - 1)]; return { status: a.status, timedOut: false, output: a.output }; };
  return { exec, asked };
};

test("preflight: a failing command holds every start, the runs stay Queued, and the pool says which command and why", async () => {
  const { exec } = answering([{ status: 1, output: "EXPIRED: run assume repo-resources\nsecond line" }]);
  const { pool, entry, fakeHerdr } = setup({ max: 2, keys: ["NBF-1", "NBF-2"], tickets: { preflight: [FAILING_LOGIN] }, preflight: exec });
  await pool.tick();
  assert.deepEqual(["NBF-1", "NBF-2"].map((k) => entry(k).phase), ["queued", "queued"]);
  assert.ok(fakeHerdr.calls.every((arguments_) => !arguments_.includes("start")), "no worker was started");
  assert.deepEqual({ ...present(pool.held(), "the hold the pool placed on starts"), since: 0 }, { name: "fontawesome login", reason: "EXPIRED: run assume repo-resources", since: 0 });
});

test("preflight: a command that passes starts the runs, and a pass stands, so the command is not run at every tick", async () => {
  let clock = 100_000;
  const { exec, asked } = answering([{ status: 0, output: "" }]);
  const { pool, entry } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: { preflight: [FAILING_LOGIN] }, preflight: exec, now: () => clock });
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running");
  assert.equal(pool.held(), null);
  clock += 10_000;
  await pool.tick();
  assert.equal(asked.length, 1, "within a minute of a pass the command is not asked again");
});

test("preflight: a held queue starts its runs once the command passes, and the reason is gone", async () => {
  let clock = 100_000;
  const { exec, asked } = answering([{ status: 1, output: "expired" }, { status: 0, output: "" }]);
  const { pool, entry } = setup({ max: 1, keys: ["NBF-1"], tickets: { preflight: [FAILING_LOGIN] }, preflight: exec, now: () => clock });
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "queued");
  assert.equal(pool.held()?.reason, "expired");
  clock += 30_000;
  await pool.tick();
  assert.equal(asked.length, 1, "a failure is tried again only after a minute");
  clock += 31_000;
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running");
  assert.equal(pool.held(), null);
});

test("preflight: a host that names none runs no command and holds nothing", async () => {
  const { exec, asked } = answering([{ status: 1, output: "would refuse" }]);
  const { pool, entry } = setup({ max: 1, keys: ["NBF-1"], tickets: {}, preflight: exec });
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running");
  assert.deepEqual([asked.length, pool.held()], [0, null]);
});

test("preflight: nothing is asked while nothing is waiting to start", async () => {
  const { exec, asked } = answering([{ status: 1, output: "would refuse" }]);
  const { pool } = setup({ max: 1, keys: [], tickets: { preflight: [FAILING_LOGIN] }, preflight: exec });
  await pool.tick();
  assert.equal(asked.length, 0);
});

const SHELL_TRY_MS = 500;
const SHELL_TRIES = 30;
const BUSY = "agent_pane_busy";

/** A pool starting NBF-1 while herdr refuses its agent starts with `refusals`, in order, and every half-second wait it makes. */
async function startRefused(refusals: string[]) {
  const waits: number[] = [];
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, wait: async (ms) => { waits.push(ms); } });
  made.fakeHerdr.refusals.push(...refusals);
  await made.pool.tick();
  const starts = made.fakeHerdr.calls.filter((arguments_) => arguments_.includes("start")).length;
  return { ...made, starts, shellWaits: waits.filter((ms) => ms === SHELL_TRY_MS) };
}

test("a start waits for a new pane's shell, and goes on once herdr accepts it", async () => {
  const { fakeHerdr, entry, starts, shellWaits } = await startRefused([BUSY, BUSY, BUSY]);
  assert.equal(entry("NBF-1").phase, "running");
  assert.equal(shellWaits.length, 3, "one half-second wait for each refusal");
  assert.equal(fakeHerdr.calls.filter((arguments_) => arguments_.includes("create")).length, 1, "the same workspace is started again, not a new one");
  assert.equal(starts, 4);
});

test("a pane whose shell never comes up fails the run after 30 tries, and closes its workspace", async () => {
  const { fakeHerdr, entry, starts, shellWaits } = await startRefused(Array.from({ length: 1000 }, () => BUSY));
  const outcome = entry("NBF-1").outcome;
  assert.equal(outcome?.kind, "crashed");
  assert.match(outcome?.kind === "crashed" ? outcome.reason : "", /herdr could not start Claude for NBF-1/);
  assert.equal(starts, SHELL_TRIES);
  assert.equal(shellWaits.length, SHELL_TRIES - 1);
  assert.ok(fakeHerdr.calls.some((arguments_) => arguments_.includes("close")), "the workspace it opened is closed");
});

test("any other refusal fails the start at once, without waiting", async () => {
  const { entry, starts, shellWaits } = await startRefused(["agent_pane_not_found"]);
  assert.equal(entry("NBF-1").outcome?.kind, "crashed");
  assert.equal(shellWaits.length, 0);
  assert.equal(starts, 1);
});

test("a refusal that is not the busy one ends the waiting at once, after some busy ones", async () => {
  const { entry, starts, shellWaits } = await startRefused([BUSY, BUSY, "agent_pane_not_found"]);
  assert.equal(entry("NBF-1").outcome?.kind, "crashed");
  assert.equal(shellWaits.length, 2);
  assert.equal(starts, 3);
});

/** A ticket that still holds an open decision in its Acceptance: the line the start guard names (A11-134). */
const OPEN_DECISION = "## Acceptance\n\n### 4. Decide whether to isolate the failing ticket or keep the stall\n";

/**
 * NBF-1's work run starts although its ticket holds an open decision: the planner settled it, and a worker decides the rest (A11-257, which replaced A11-134's hold).
 * @param made the setup NBF-1 was queued in, after its one tick
 */
function assertStartedDespiteDecision(made: ReturnType<typeof setup>): void {
  assert.notEqual(made.entry("NBF-1").outcome?.kind, "needs-human", "it is not handed to a person");
  assert.equal(made.fakeHerdr.calls.some((arguments_) => arguments_.includes("start")), true, "a worker is started");
}

test("A11-257: a work run starts on a ticket with an open decision: nothing holds it for a person", async () => {
  const made = setup({ max: 1, keys: ["NBF-1"] });
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, ticket: { ...entry.ticket, description: OPEN_DECISION } })) });
  await made.pool.tick();
  assertStartedDespiteDecision(made);
});

async function plannedWith(plan: string, ticket: Partial<Ticket> = {}) {
  const { tracker, attached } = planTracker();
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, ticket: { ...entry.ticket, ...ticket } })) });
  await made.pool.tick();
  const directory = ticketDirectory(made.settings, "NBF-1");
  writeFileSync(join(directory, "plan", "NBF-1-0001-plan-fit.md"), plan);
  await endWith({ pool: made.pool, status: made.status }, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
  return { attached, entry: made.entry, dir: directory };
}

test("A11-257: a plan that records a product decision as made without a person is attached as any plan is: a Product: bullet is no longer a defect", async () => {
  const { attached } = await plannedWith("# Fit\n\n## Decisions made without a person\n\n- Technical: the phrase list.\n- Product: the empty state says none. Reason: the board's other lists do.\n");
  assert.deepEqual(attached.map(({ key }) => key), ["NBF-1"]);
});

const SCREEN_TICKET = { description: "## Acceptance\n\n- The board shows the pill.\n\n**Screen:** yes\n" };

test("A11-257: the plan of a screen ticket with no grilled behaviour is refused without `**Behaviour:** settled by the planner`, and attached with it", async () => {
  const bare = await plannedWith("# Fit\n\n## Decisions made without a person\n\n- Technical: the phrase list.\n", SCREEN_TICKET);
  assert.deepEqual(bare.attached, [], "nothing is attached");
  assert.equal(bare.entry("NBF-1").outcome, undefined, "sent back to its planner, not to a person (A11-484)");
  assert.match(sentBackWords(bare.dir), /the plan must settle its behaviour: add the line `\*\*Behaviour:\*\* settled by the planner`/);
  const settled = await plannedWith("# Fit\n\n## Behaviour\n\n**Behaviour:** settled by the planner\n\n- The pill says Held. Reason: the board's word for it.\n", SCREEN_TICKET);
  assert.deepEqual(settled.attached.map(({ key }) => key), ["NBF-1"]);
});

/**
 * A Grill run's agent works, leaves its answers and its outcome, and goes idle: the run's outcome is read (A11-134).
 * @param fixture the Grill run's setup
 * @param outcome the outcome the agent writes last
 * @param answers the answers the agent leaves, or none
 */
async function grillEnds(fixture: ReturnType<typeof grilling>, outcome: Record<string, unknown>, answers?: string): Promise<void> {
  await fixture.pool.tick();
  await agentIs(fixture, fixture.name, "working");
  if (answers !== undefined) writeFileSync(join(fixture.dir, DECISIONS_FILE), answers);
  leaveOutcome(fixture.dir, outcome);
  await agentIs(fixture, fixture.name, "idle");
  await writerSettled();
}

/** A Grill run on NBF-1 whose ticket says `current` now and held `startedFrom` when the Grill started, on a tracker that records each write (A11-134). */
function grilling(current: string, startedFrom: string = current) {
  const written: WrittenTicket[] = [];
  const tracker: TicketSource = { ...trackerOf({ "NBF-1": { description: current } }), updateTicketText: async (key, text) => { written.push({ key, text }); } };
  const fixture = writing({ request: { id: "g1", request: "Grill NBF-1", mode: "grill", form: {}, ticket: "NBF-1", startedFrom }, tickets: WRITER, tracker: tracker });
  return { ...fixture, written };
}

const GRILLED_TEXT = "## Acceptance\n\n- Decide whether the list sorts.\n";

test("A11-134: a Grill run that ends decided writes its answers under the ticket's text, with the marker that settles them, and files no ticket", async () => {
  const fixture = grilling(GRILLED_TEXT);
  await grillEnds(fixture, { kind: "decided", ticket: "NBF-1" }, "## Decisions\n\n**Sort?** Yes.\n");
  assert.deepEqual(fixture.written, [{ key: "NBF-1", text: { description: `${GRILLED_TEXT.trimEnd()}\n\n## Decisions\n\n**Sort?** Yes.\n\n**Decisions:** settled` } }]);
  assert.deepEqual([fixture.run().phase, fixture.run().failure, fixture.run().tickets, writerStatus(fixture.run())], ["finished", undefined, [], "done"]);
  assert.equal(fixture.store.get().entries.length, 0, "no ticket is queued");
});

test("A11-134: a Grill whose ticket changed while it ran writes nothing, and the run fails saying so", async () => {
  const fixture = grilling("## Acceptance\n\n- Decide whether the list sorts, and the rows too.\n", GRILLED_TEXT);
  await grillEnds(fixture, { kind: "decided", ticket: "NBF-1" }, "## Decisions\n\n**Sort?** Yes.\n");
  assert.deepEqual(fixture.written, []);
  assert.equal(writerStatus(fixture.run()), "failed");
  assert.match(fixture.run().failure ?? "", /NBF-1 changed while it was grilled, so nothing was written: Grill it again/);
});

test("HEY-406: a Grill writes its answers when all that changed while it ran is an entry the board wrote for the record", async () => {
  const fixture = grilling(`${GRILLED_TEXT}\n## Decisions (the chairman, 2026-12-25)\n\n* **Decision:** Arm it.\n`, GRILLED_TEXT);
  fixture.store.set(withBoardRecord(fixture.store.get(), "NBF-1", "Arm it."));
  await grillEnds(fixture, { kind: "decided", ticket: "NBF-1" }, "## Decisions\n\n**Sort?** Yes.\n");
  assert.deepEqual([fixture.run().failure, fixture.written.length], [undefined, 1]);
  assert.match(present(fixture.written[0].text.description, "the ticket description the board wrote"), /Arm it\.[\s\S]*\*\*Sort\?\*\* Yes\./, "the board's entry stays in the ticket");
  assert.equal("boardRecords" in shownWriter(fixture.run(), [fixture.run()]), false, "the page is not sent the record");
});

test("A11-134: a Grill that answered no section the ticket still needs ends failed, naming the section", async () => {
  const fixture = grilling(GRILLED_TEXT);
  await grillEnds(fixture, { kind: "decided", ticket: "NBF-1" }, "## Behaviour\n\n**Empty?** Says none.\n");
  assert.deepEqual(fixture.written, []);
  assert.match(fixture.run().failure ?? "", /decisions\.md has no ## Decisions section, which NBF-1 still needs/);
});

test("A11-134: a Grill run's brief grills its ticket, and the run is granted no tool that files a ticket", async () => {
  const fixture = grilling(GRILLED_TEXT);
  await fixture.pool.tick();
  const brief = readFileSync(join(fixture.dir, "brief.md"), "utf8");
  assert.match(brief, /^# Grill NBF-1: Title NBF-1\n/);
  assert.match(brief, /File no ticket, attach nothing, and change nothing in the tracker/);
  const writerFile = readFileSync(join(fixture.dir, WRITER_FILE), "utf8");
  assert.deepEqual(JSON.parse(writerFile).tools, []);
});

test("A11-257: a decision the tracker gains after a ticket is queued holds its work run no more than one it had: the worker starts", async () => {
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: trackerOf({ "NBF-1": { description: OPEN_DECISION } }) });
  await made.pool.tick();
  assertStartedDespiteDecision(made);
});
