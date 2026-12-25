// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, herdr, the tracker and the clock are all injected fakes; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { ARM, FIRST_FLOW_NOTE, MINUTE as MIN, NO_FLOW } from "../board-view/not-merging.test.support.ts";
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { DECISIONS_CHANGED } from "../decisions/decisions-change.ts";
import { droppedRoundSignals } from "../dropped-rounds/detect.ts";
import { DECISIONS_ROUND_FILE } from "../decisions/decisions-files.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { settleDecision } from "../pool/standoff/pool-deciding.ts";
import { PLANNER, settled } from "../pool/standoff/pool-standoff-fixture.ts";

import { capPlannerRound } from "../queue/queue-cap.ts";
import { requeueForUpdate } from "../queue/queue-pins.ts";
import { settleRoundPulls } from "../queue/queue-round-pulls.ts";
import { standoffRound } from "../queue/queue-standoff.ts";
import { finish, markRunning, recordPullStates, respond } from "../queue/queue-transitions.ts";
import { retry, type Entry, type Outcome, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { descriptionHash, ticketReadOf } from "../ticket-source/ticket-read.ts";
import { trackerWriteRoute } from "../board-routes/tracker-write-route.ts";

const REPO = "a11ign/nbl-ui-netbox";
const HEAD = "h1";
const BODY = "Closes NBF-1\n\n## Outside-Region\n\nnone\n";
const BEFORE = "Rework the merge flow.\n\n## Done-when\n\n- it merges\n\n## Decisions (the chairman, 2026-10-24)\n\n- Keep the ruleset.\n";
const NEW_LINE = "- Private repositories get a merge bot, not a ruleset.";
const AFTER = `${BEFORE}\n## Decisions (the chairman, 2026-10-26)\n\n${NEW_LINE}\n`;

const clock = { ms: 0 };

/**
 * A person presses Respond on the run, its round starts, and the brief the worker is given is read.
 *
 * @param run the finished run to respond on
 * @param run.fixture the pool's fixture, whose store the Respond changes
 * @param run.pool the pool that starts the round
 * @param run.dir the ticket's folder, where the brief is written
 */
async function respondAndRead({ fixture, pool, dir }: Pick<ReturnType<typeof finishedRun>, "fixture" | "pool" | "dir">): Promise<string> {
  fixture.store.set(respond(fixture.store.get(), "NBF-1", { now: clock.ms }));
  clock.ms += MIN;
  await pool.tick();
  await settled();
  return readFileSync(join(dir, "brief.md"), "utf8");
}

/**
 * A finished run NBF-1 holding pull request 1 and briefed with `BEFORE`, over a tracker whose ticket reads the description given. `over` changes the run.
 *
 * @param options the run's changes and the ticket's text
 * @param options.over the fields of the run's entry to change
 * @param options.description the ticket's description, as the tracker reads it
 */
function finishedRun({ over = {}, description = AFTER }: { over?: Partial<Entry>; description?: string } = {}) {
  clock.ms = 30 * MIN;
  const text = { description };
  const { tracker, asked } = trackerOf(text);
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { drafts: false }, now: () => clock.ms, descriptions: { "NBF-1": BEFORE }, source: tracker });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: HEAD, body: BODY, settled: true, trust: "inside" });
  endRun(fixture, { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome, { rounds: 1, ...over });
  const pool = fixture.restart({ codeHost: host, git: async () => "" });
  const entry = () => fixture.store.get().entries[0];
  return { fixture, host, pool, entry, url, text, asked, dir: ticketDir(fixture.settings, "NBF-1") };
}

/**
 * A tracker that holds NBF-1 as `text.description`, the way Linear gives its text, for one call and for many keys.
 *
 * @param text the ticket's text
 * @param text.description the ticket's description, as the tracker gives it
 */
function trackerOf(text: { description: string }): { tracker: TicketSource; asked: string[][] } {
  const fake = createFakeTracker([fakeTicket("NBF-1", { description: BEFORE })]);
  const asked: string[][] = [];
  const tracker: TicketSource = {
    ...fake,
    read: async (key) => { const held = await fake.read(key); return held === null ? null : { ...held, description: text.description }; },
    changedSince: undefined,
    texts: async (keys) => { asked.push([...keys]); return new Map(keys.map((key) => [key, { description: text.description, updatedAt: "2026-10-26T21:30:34.076Z" }])); },
  };
  return { tracker, asked };
}

/**
 * The pool's run NBF-1 made a finished one that ended on `outcome` and was briefed with `BEFORE`; `over` changes it.
 *
 * @param fixture the pool fixture whose store holds the run
 * @param outcome how the run ended
 * @param over the entry fields to change
 */
function endRun(fixture: ReturnType<typeof poolFixture>, outcome: Outcome, over: Partial<Entry> = {}): void {
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15 * MIN, outcome, briefedAgainst: ticketReadOf({ description: BEFORE }, 0), ...over }] });
}

/**
 * The first `## ` heading of a brief.
 *
 * @param text the brief's text
 */
const firstSection = (text: string): string => text.split("\n").find((line) => line.startsWith("## ")) ?? "";

test("A11-305: a Decisions entry added to a ticket with an open pull request starts a round, with no one pressing Respond, and the round's brief opens with it", async () => {
  const { fixture, pool, entry, url, dir, host } = finishedRun();
  await pool.refreshTracker();
  const round = entry();
  assert.equal(round.phase, "queued", "the board queued a round");
  assert.deepEqual(round.review?.map((pull) => pull.url), [url], "for the ticket's open pull request");
  assert.equal(round.decisions, true);
  assert.equal(round.asked, undefined, "nobody asked");
  assert.equal(round.rounds, 1, "it counts toward no cap: a person wrote the change");
  const logged = fixture.store.get().runLog?.["NBF-1"]?.filter((event) => event.kind === "round").at(-1);
  assert.ok(logged?.kind === "round" && logged.cause === "decisions" && logged.reason === "## Decisions (the chairman, 2026-10-26)");

  clock.ms += MIN;
  await pool.tick();
  await settled();
  assert.equal(entry().phase, "running", "and it starts like any round");
  const brief = readFileSync(join(dir, "brief.md"), "utf8");
  assert.equal(firstSection(brief), "## The ticket's Decisions changed", "its first section is the change");
  assert.ok(brief.includes(DECISIONS_CHANGED));
  assert.ok(brief.includes(`+ ${NEW_LINE}`));
  assert.match(brief, /decisions round/);
  const mark = JSON.parse(readFileSync(join(dir, DECISIONS_ROUND_FILE), "utf8")) as { added: string[]; heads: Record<string, string> };
  assert.deepEqual(mark, { added: ["## Decisions (the chairman, 2026-10-26)", NEW_LINE], heads: { [url]: HEAD } }, "the Stop hook is left the new lines and the head the pull request had");
  assert.ok(host.calls.includes(`readReviewState ${url} fresh`), "A11-365: the head is read afresh, since the Stop hook compares it with the pull request later and a read shared with the sweep can be as old as the sweep");
  assert.ok(fixture.herdr.calls.some((call) => call.some((arg) => arg.includes("This ticket's Decisions changed."))), "and the agent starts on a prompt that says why");
});

test("A11-305: the round is started once: the run is briefed with the new text, so the same Decisions start nothing again", async () => {
  const { fixture, pool, entry } = finishedRun();
  await pool.refreshTracker();
  clock.ms += MIN;
  await pool.tick();
  await settled();
  fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), phase: "finished", finishedAt: clock.ms }] });
  await pool.refreshTracker();
  assert.equal(entry().phase, "finished", "no second round");
  assert.equal(fixture.store.get().runLog?.["NBF-1"]?.filter((event) => event.kind === "round").length, 1);
});

test("A11-305: a change that adds no Decisions line starts no round: other text, a decision taken out, an unchanged ticket", async () => {
  for (const description of [BEFORE, `${BEFORE}\n## Notes\n\nmore prose\n`, "Rework the merge flow.\n\n## Done-when\n\n- it merges\n"]) await assertAsksTrackerForNoChange(description);
});

async function assertAsksTrackerForNoChange(description: string): Promise<void> {
  const { pool, entry, asked } = finishedRun({ description });
  await pool.refreshTracker();
  assert.equal(entry().phase, "finished", description);
  assert.deepEqual(asked.at(-1), ["NBF-1"], "the tracker was asked");
  assert.equal(entry().decisionsPending, undefined);
}

test("A11-305: the tracker is asked only about runs it can tell a change for: one with a pull request open and a record of the text it was briefed with", async () => {
  const unrecorded = finishedRun({ over: { briefedAgainst: undefined } });
  await unrecorded.pool.refreshTracker();
  assert.deepEqual(unrecorded.asked, [], "no record of what it was briefed with");
  assert.equal(unrecorded.entry().phase, "finished");
  const merged = finishedRun({ over: { pullStates: { "https://github.com/a11ign/nbl-ui-netbox/pull/1": "merged" } } });
  await merged.pool.refreshTracker();
  assert.deepEqual(merged.asked, [], "its pull request merged");
  const settledTicket = finishedRun({ over: { trackerState: "completed" } });
  await settledTicket.pool.refreshTracker();
  assert.deepEqual(settledTicket.asked, [], "the tracker completed the ticket");
});

test("A11-305: a run the board cannot start a round for is marked instead, and the mark goes when the Decisions read as the run was briefed with", async () => {
  for (const [name, over] of [["a parked run", { workspace: "w1", pane: "w1:p1" }], ["drafts a person approves", { outcome: { kind: "draft-pr", prs: [{ repo: "nbl-ui-netbox", url: "https://github.com/a11ign/nbl-ui-netbox/pull/1" }] } as Outcome }]] as const) await assertMarksUntilDecisionsRead(name, over);
});

async function assertMarksUntilDecisionsRead(name: string, over: Partial<Entry>): Promise<void> {
  const { pool, entry, text } = finishedRun({ over });
  await pool.refreshTracker();
  assert.equal(entry().phase, "finished", name);
  assert.equal(entry().decisionsPending?.added.at(-1), NEW_LINE, name);
  const written = JSON.stringify(entry());
  await pool.refreshTracker();
  assert.equal(JSON.stringify(entry()), written, `${name}: a later read finds the same state and rewrites nothing`);
  text.description = BEFORE;
  await pool.refreshTracker();
  assert.equal(entry().decisionsPending, undefined, `${name}: the mark goes with the change`);
}

test("HEY-348: a refresh logs a held decision once, and the decision's removal logs it cleared", async () => {
  const { fixture, pool, text } = finishedRun({ over: { workspace: "w1", pane: "w1:p1" } });
  const held = () => (fixture.store.get().runLog?.["NBF-1"] ?? []).flatMap((event) => (event.kind === "decision-held" ? [event.step] : []));
  await pool.refreshTracker();
  await pool.refreshTracker();
  assert.deepEqual(held(), ["held"]);
  text.description = BEFORE;
  await pool.refreshTracker();
  await pool.refreshTracker();
  assert.deepEqual(held(), ["held", "cleared"]);
});

test("A11-305: Respond on a run whose Decisions changed leads its brief with the change, whatever else the round answers", async () => {
  const run = finishedRun();
  const brief = await respondAndRead(run);
  assert.equal(run.entry().asked, true);
  assert.equal(run.entry().decisions, undefined);
  assert.equal(firstSection(brief), "## The ticket's Decisions changed");
  assert.ok(brief.includes(DECISIONS_CHANGED));
  assert.ok(brief.includes(`+ ${NEW_LINE}`), "with the same diff");
  assert.match(brief, /A person asked you to answer the current feedback/, "and it is still the round a person asked for");
  assert.ok(existsSync(join(run.dir, DECISIONS_ROUND_FILE)), "held to it at the Stop hook as well");
});

test("A11-305: a round that finds the Decisions as the last round read them has no such section and leaves the Stop hook no mark", async () => {
  const run = finishedRun({ description: BEFORE });
  const brief = await respondAndRead(run);
  assert.ok(!brief.includes("## The ticket's Decisions changed"));
  assert.ok(!existsSync(join(run.dir, DECISIONS_ROUND_FILE)));
});

/** A finished run whose approved pull request adds the repository's first merge flow, over a tracker whose ticket reads `AFTER`: the card of A11-291 for a pull request about to change. */
function firstFlowRun() {
  const text = { description: AFTER };
  const { tracker } = trackerOf(text);
  const host = createFakeCodeHost("worker-bot");
  const repo = "a11ign/plugin";
  const { url } = host.seedPull(repo, 10, { head: "91cfe96d0a1b2c3d4e5f", files: ["README.md", ARM], queue: { queued: false, removals: [] }, feedback: { reviewDecision: "approved", verdictAtHead: "approved", armed: false } });
  host.seedMergeFlow(repo, NO_FLOW);
  clock.ms = 30 * MIN;
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { drafts: false }, now: () => clock.ms, descriptions: { "NBF-1": BEFORE }, source: tracker });
  endRun(fixture, { kind: "ready-pr", prs: [{ repo: "plugin", url }] } as Outcome);
  return { fixture, pool: fixture.restart({ codeHost: host }), entry: () => fixture.store.get().entries[0], text };
}

test("A11-305: the first-merge-flow card is not raised for a pull request whose ticket has a round pending on a Decisions change", async () => {
  const run = firstFlowRun();
  await run.pool.refreshTracker();
  assert.equal(run.entry().phase, "queued");
  await run.pool.watchFeedback();
  assert.equal(run.entry().mergeNote, undefined, "no person is asked to merge a pull request that is about to change");
  assert.notEqual(runStatus(run.entry()), "needs-you");
});

test("A11-305: a note raised before the board read the change goes when the round is queued", async () => {
  const run = firstFlowRun();
  run.text.description = BEFORE;
  await run.pool.watchFeedback();
  assert.equal(run.entry().mergeNote, FIRST_FLOW_NOTE, "before the change, the card is raised as A11-291 made it");
  assert.equal(runStatus(run.entry()), "needs-you");
  run.text.description = AFTER;
  await run.pool.refreshTracker();
  assert.equal(run.entry().phase, "queued");
  assert.equal(run.entry().mergeNote, undefined, "the round dropped the note, with the rest of what a finished run holds");
  assert.notEqual(runStatus(run.entry()), "needs-you");
});

test("A11-305: a run with no record of what it was briefed with is told of no change", async () => {
  const legacy = finishedRun({ over: { briefedAgainst: undefined } });
  const brief = await respondAndRead(legacy);
  assert.ok(!brief.includes("## The ticket's Decisions changed"), "nothing to compare with");
  assert.ok(!existsSync(join(legacy.dir, DECISIONS_ROUND_FILE)));
});

test("A11-305: a retried Decisions round is still a Decisions round, and the cause that started it is not lost", () => {
  const { fixture } = finishedRun();
  const queue = fixture.store.get();
  const pulls = queue.entries[0].outcome && "prs" in queue.entries[0].outcome ? queue.entries[0].outcome.prs : [];
  const crashed = { ...queue, entries: [{ ...queue.entries[0], review: pulls, decisions: true, outcome: { kind: "crashed", reason: "the agent exited" } as Outcome }] };
  const retried = retry(crashed, "NBF-1", { now: clock.ms }).entries[0];
  assert.equal(retried.phase, "queued");
  assert.equal(retried.decisions, true, "it is not retried as the round for approved drafts");
});

test("HEY-158: a Decision added to a run whose only pull request merged records nothing on the queue, and a dismissal then leaves it off the queue too", async () => {
  const { fixture, pool, entry } = finishedRun({ over: { pullStates: { "https://github.com/a11ign/nbl-ui-netbox/pull/1": "merged" } } });
  await pool.refreshTracker();
  clock.ms += MIN;
  await pool.tick();
  await settled();
  assert.equal(entry().phase, "finished", "no round queued");
  assert.deepEqual(fixture.store.get().runLog?.["NBF-1"]?.filter((event) => event.kind === "round" || event.kind === "requeued"), []);
  pool.dismiss("NBF-1");
  await pool.refreshTracker();
  await pool.tick();
  await settled();
  assert.deepEqual(fixture.store.get().entries, [], "dismissed, and nothing queued after it");
  assert.equal(fixture.store.get().runLog?.["NBF-1"]?.at(-1)?.kind, "dismissed");
});

const AT_WORK: Partial<Entry> = { phase: "running", outcome: undefined, finishedAt: undefined, review: undefined };

/** A decision read while `over` leaves the run's session open is one item once its pull request is seen merged as the session ends, and none before. */
async function assertListedAfterSession(over: Partial<Entry>): Promise<void> {
  const { listed, end, merge, pool } = await mergedDuring(over);
  await pool.refreshTracker();
  assert.deepEqual(listed(), [], "nothing before the merge");
  end();
  merge();
  assert.equal(listed().length, 1, JSON.stringify(over));
  assert.match(listed()[0].reason, /no round could start for a change of its Decisions/);
}

/** A run `over` leaves at work on its open pull request, after a refresh read the new Decisions. `end` finishes it, and `merge` records its pull request merged, as the refresh after it does. */
async function mergedDuring(over: Partial<Entry>) {
  const run = finishedRun();
  const { outcome } = run.entry();
  const review = outcome && "prs" in outcome ? outcome.prs : [];
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), ...AT_WORK, review, ...over }] });
  mkdirSync(run.dir, { recursive: true });
  await run.pool.refreshTracker();
  const listed = () => droppedRoundSignals(run.fixture.store.get().runLog ?? {}, clock.ms, run.fixture.store.get().entries);
  const end = () => run.fixture.store.set(finish(markRunning(run.fixture.store.get(), "NBF-1", { workspace: "w1", pane: "w1:p1" }), "NBF-1", { outcome: { kind: "reviewed", prs: [...review] }, now: clock.ms }));
  const merge = () => run.fixture.store.set(recordPullStates(run.fixture.store.get(), new Map([["NBF-1", { [run.url]: "merged" as const }]]), clock.ms));
  return { ...run, listed, end, merge };
}

test("HEY-348: a decision added while a run is at work or in a talk session is one item when its pull request merges before the run ends", async () => {
  for (const over of [{}, { waiting: true }, { talk: true }, { talk: true, phase: "queued" }] as const) await assertListedAfterSession(over);
});

const PLANNERS: readonly Partial<Entry>[] = [{ capRound: { latest: "still red" } }, { standoff: { stage: "planner" } as Entry["standoff"] }];
const PLANNERS_ROUNDS: readonly Partial<Entry>[] = PLANNERS.flatMap((planner) => [planner, { ...planner, phase: "queued" as const }]);

test("HEY-380: a decision added during a planner's round, queued or running, is one item when its pull request merges before the round ends", async () => {
  for (const over of PLANNERS_ROUNDS) await assertListedAfterSession(over);
});

test("HEY-380: a decision held during a planner's round says so, and the planner is not told of it", async () => {
  for (const over of PLANNERS_ROUNDS) await assertHeldUntold(over);
});

/** A planner's round left as `over` holds the new Decisions with its own reason, and nothing is sent to its agent. */
async function assertHeldUntold(over: Partial<Entry>): Promise<void> {
  const { fixture, entry } = await mergedDuring(over);
  const held = (fixture.store.get().runLog?.["NBF-1"] ?? []).flatMap((event) => (event.kind === "decision-held" && event.step === "held" ? [[event.why, event.atWork]] : []));
  assert.deepEqual(held, [["a planner's round was open on its run", undefined]], JSON.stringify(over));
  assert.deepEqual(fixture.herdr.calls.filter((call) => call.includes("prompt")), []);
  assert.equal(entry().briefedAgainst?.description, BEFORE);
}

test("HEY-380: a decision taken back during a planner's round leaves nothing", async () => {
  for (const over of PLANNERS_ROUNDS) await assertTakenBack(over);
});

/** A decision held during the round `over` leaves and then taken back is listed by no merge. */
async function assertTakenBack(over: Partial<Entry>): Promise<void> {
  const { entry, listed, end, merge, text, pool } = await mergedDuring(over);
  assert.ok(entry().decisionsPending, `POSITIVE CONTROL: it was held: ${JSON.stringify(over)}`);
  text.description = BEFORE;
  await pool.refreshTracker();
  assert.equal(entry().decisionsPending, undefined, JSON.stringify(over));
  end();
  merge();
  assert.deepEqual(listed(), [], JSON.stringify(over));
}

test("HEY-380: a planner's round the board stops and queues again keeps the held decision, which a merge then lists", async () => {
  await assertListedAfterRequeue((queue) => capPlannerRound(queue, queue.entries[0], { feedback: "still red", now: clock.ms }));
  await assertListedAfterRequeue((queue) => standoffRound({ ...queue, entries: [{ ...queue.entries[0], standoff: STANDOFF }] }, "NBF-1", { stage: "planner", feedback: "not convinced", now: clock.ms }));
});

const STANDOFF: Entry["standoff"] = { url: "https://github.com/a11ign/nbl-ui-netbox/pull/1", head: HEAD, review: "blocked", reasons: "blocked", reply: "no", decisions: null, stage: "open" };

/** The planner's round `route` queues is started, holds the new Decisions, is stopped for an update and queued again, and its pull request then merges. */
async function assertListedAfterRequeue(route: (queue: Queue) => Queue): Promise<void> {
  const { fixture, pool, entry, url } = finishedRun();
  fixture.store.set(markRunning(route(fixture.store.get()), "NBF-1", { workspace: "w1", pane: "w1:p1" }));
  await pool.refreshTracker();
  assert.ok(entry().decisionsPending, "POSITIVE CONTROL: it was held");
  fixture.store.set(requeueForUpdate(fixture.store.get(), "NBF-1", { target: "9.9.9", now: clock.ms }));
  assert.equal(entry().phase, "queued", "POSITIVE CONTROL: the round was queued again");
  fixture.store.set(settleRoundPulls(fixture.store.get(), "NBF-1", { states: { [url]: "merged" }, now: clock.ms }));
  assert.equal(droppedRoundSignals(fixture.store.get().runLog ?? {}, clock.ms, fixture.store.get().entries).length, 1);
}

test("HEY-380: the deciding agent's own decision, read while its round is still writing it, is not left held", async () => {
  const { fixture, pool, entry, text } = finishedRun({ description: BEFORE });
  const planner = { ...entry(), ...AT_WORK, review: [{ repo: "nbl-ui-netbox", url: STANDOFF!.url }], standoff: { ...STANDOFF!, stage: "planner" as const } };
  fixture.store.set({ ...fixture.store.get(), entries: [planner] });
  const source: TicketSource = { ...trackerOf(text).tracker, updateTicketText: async (_key, written) => { Object.assign(text, written); await pool.refreshTracker(); } };
  const ctx = { source, now: () => clock.ms, store: fixture.store, pullReads: new Map() } as unknown as PoolContext;
  await settleDecision(ctx, planner, { decision: "upheld", reason: "the worker is right" });
  const steps = (fixture.store.get().runLog?.["NBF-1"] ?? []).flatMap((event) => (event.kind === "decision-held" ? [event.step] : []));
  assert.deepEqual(steps, ["held", "cleared"]);
  assert.equal(entry().decisionsPending, undefined);
});

test("HEY-348: a talk session is not told of a change, and a decision taken back during one leaves nothing", async () => {
  const { fixture, listed, end, merge, text, pool } = await mergedDuring({ talk: true });
  assert.deepEqual(fixture.herdr.calls.filter((call) => call.includes("prompt")), []);
  text.description = BEFORE;
  await pool.refreshTracker();
  end();
  merge();
  assert.deepEqual(listed(), []);
});

test("HEY-348: a run told of the change that ended with its pull request open has had it, so a later merge lists nothing", async () => {
  const { entry, listed, end, merge, pool } = await mergedDuring({ workspace: "w1", pane: "w1:p1" });
  assert.equal(entry().briefedAgainst?.description, AFTER, "POSITIVE CONTROL: it was told");
  end();
  await pool.refreshTracker();
  merge();
  assert.deepEqual(listed(), []);
});

/** A finished run whose ticket gains a link of `kind` gets no round and no hold. */
async function assertLinkAsksNothing(kind: "blocks" | "related"): Promise<void> {
  const run = finishedRun({ description: BEFORE });
  await recordLink(run.text, kind);
  assert.notEqual(run.text.description, BEFORE, "POSITIVE CONTROL: the link is in the Decisions");
  assert.deepEqual(await holdsAfterRead(run), [], kind);
  assert.equal(run.entry().phase, "finished", kind);
  assert.equal(run.entry().decisionsPending, undefined, kind);
}

/**
 * A link from NBF-1 to another ticket, recorded as `link` records it, into the `text` the board's tracker reads, as the relation `kind`.
 */
async function recordLink(text: { description: string }, kind: "blocks" | "related"): Promise<void> {
  const { tracker } = trackerOf(text);
  const source: TicketSource = {
    ...tracker,
    read: async (key) => (key === "NBF-2" ? fakeTicket("NBF-2") : tracker.read(key)),
    updateTicketText: async (_key, written) => { Object.assign(text, written); },
    link: async () => ({ added: true }),
  };
  const body = { other: "NBF-2", kind, reason: "NBF-2 needs the route.\n\nMerge this one first.", who: "Dana", confirm: true };
  const answer = await trackerWriteRoute({ source, now: () => clock.ms }, { method: "POST", path: "/api/tracker/NBF-1/link", body });
  assert.equal(answer?.[0], 200, JSON.stringify(answer));
}

/** The holds asked of the code host `host` once the board of `pool` has read the ticket and made a pass. */
async function holdsAfterRead({ pool, host }: Pick<ReturnType<typeof finishedRun>, "pool" | "host">) {
  await pool.refreshTracker();
  clock.ms += MIN;
  await pool.tick();
  await settled();
  return host.queues.holds;
}

test("HEY-365: a link the board records starts no round and holds no pull request", async () => {
  await assertLinkAsksNothing("blocks");
  await assertLinkAsksNothing("related");
});

/** A finished run whose ticket gains a person's decision, after whatever `first` writes, gets a Decisions round and a hold. */
async function assertDecisionHolds(first: (text: { description: string }) => Promise<void>): Promise<void> {
  const run = finishedRun({ description: BEFORE });
  await first(run.text);
  run.text.description = `${run.text.description}\n## Decisions (the chairman, 2026-10-26)\n\n${NEW_LINE}\n`;
  assert.deepEqual(await holdsAfterRead(run), [{ url: run.url, on: true }]);
  assert.equal(run.entry().decisions, true);
}

test("HEY-365: a person's decision, alone or beside a link, still starts a round and holds the pull request", async () => {
  await assertDecisionHolds(async () => {});
  await assertDecisionHolds((text) => recordLink(text, "blocks"));
});

test("HEY-365: a link recorded while the worker runs leaves a held decision in place", async () => {
  const { entry, text, pool, fixture, url } = finishedRun();
  fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), ...AT_WORK, review: [{ repo: "nbl-ui-netbox", url }] }] });
  await pool.refreshTracker();
  const held = entry().decisionsPending;
  assert.ok(held, "POSITIVE CONTROL: the decision is held, since no agent could be told");
  text.description = BEFORE;
  fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), briefedAgainst: ticketReadOf({ description: BEFORE }, 0) }] });
  await recordLink(text, "blocks");
  await pool.refreshTracker();
  assert.deepEqual(entry().decisionsPending, held);
});

test("HEY-365: a round started for something else after a link opens with no change of the Decisions", async () => {
  const run = finishedRun({ description: BEFORE });
  await recordLink(run.text, "blocks");
  const brief = await respondAndRead(run);
  assert.ok(brief.includes("Linked: NBF-1 blocks NBF-2"), "the ticket's text still shows the link");
  assert.ok(!brief.includes("## The ticket's Decisions changed"));
  assert.ok(!existsSync(join(run.dir, DECISIONS_ROUND_FILE)));
});

const RECORDED = "Arm https://github.com/a11ign/nbl-ui-netbox/pull/1 at h1.";
const ARMED = `${BEFORE}\n## Decisions (the chairman, 2026-10-26)\n\n* **Decision:** ${RECORDED}\n`;

test("HEY-406: a live worker is not prompted for the board's own entry, and the change it is told of for a person's leaves that entry out", async () => {
  const { pool, entry, text, fixture, dir } = finishedRun({ description: ARMED, over: { boardRecords: [RECORDED] } });
  fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), ...AT_WORK, review: entry().review, workspace: "w1", pane: "w1:p1" }] });
  mkdirSync(dir, { recursive: true });
  await pool.refreshTracker();
  assert.equal(entry().ticketChanges, undefined);
  assert.equal(entry().decisionsPending, undefined);
  text.description = `${ARMED}${NEW_LINE}\n`;
  await pool.refreshTracker();
  await settled();
  const told = readFileSync(join(dir, "ticket-changed-1.md"), "utf8").split("## The description now")[0];
  assert.ok(told.includes(NEW_LINE));
  assert.doesNotMatch(told, /Arm https/);
});

test("HEY-406: the deciding agent's decision starts no round when the only thing the run was not briefed with is the board's own entry", async () => {
  const { fixture, entry, text } = finishedRun({ description: ARMED, over: { boardRecords: [RECORDED] } });
  const run = { ...entry(), standoff: { ...STANDOFF!, stage: "planner" as const } };
  fixture.store.set({ ...fixture.store.get(), entries: [run] });
  const source: TicketSource = { ...trackerOf(text).tracker, updateTicketText: async (_key, written) => { Object.assign(text, written); } };
  const ctx = { source, now: () => clock.ms, store: fixture.store, pullReads: new Map() } as unknown as PoolContext;
  await settleDecision(ctx, run, { decision: "upheld", reason: "the worker is right" });
  assert.ok(entry().briefedAgainst?.description.includes("upheld") || entry().briefedAgainst?.description.includes("the worker is right"), "the run's briefing moved on to the decision");
});

test("HEY-406: a queued run held on other tickets is not let go for the board's own entry", async () => {
  const { pool, entry, fixture } = finishedRun({ description: ARMED, over: { boardRecords: [RECORDED] } });
  fixture.store.set({ ...fixture.store.get(), max: 0, entries: [{ ...entry(), phase: "queued", review: undefined, stoppedForBlocker: { keys: ["NBF-9"] } as Entry["stoppedForBlocker"] }] });
  await pool.refreshTracker();
  assert.deepEqual(entry().stoppedForBlocker?.keys, ["NBF-9"]);
});

test("HEY-406: a stamped plan is not marked stale for the board's own entry", async () => {
  clock.ms = 30 * MIN;
  const stamp = { updatedAt: null, hash: descriptionHash(BEFORE), files: [], description: BEFORE };
  const { tracker } = trackerOf({ description: ARMED });
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { drafts: false, ...PLANNER }, now: () => clock.ms, descriptions: { "NBF-1": BEFORE }, source: tracker });
  const queue = fixture.store.get();
  const stamped = { ...queue.entries[0], phase: "queued" as const, plannedAgainst: stamp };
  fixture.store.set({ ...queue, max: 0, entries: [{ ...stamped, boardRecords: [RECORDED] }] });
  const pool = fixture.restart({ codeHost: createFakeCodeHost("worker-bot") });
  await pool.refreshTracker();
  assert.equal(fixture.store.get().entries[0].ticketChange, undefined);
  fixture.store.set({ ...queue, max: 0, entries: [stamped] });
  await pool.refreshTracker();
  assert.ok(fixture.store.get().entries[0].ticketChange, "without the record the same entry marks it");
});
