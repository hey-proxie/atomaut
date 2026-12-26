// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, herdr, the tracker and the clock are all injected fakes; nothing is spawned
/**
 * HEY-195: a planner's round (round cap, stand-off) does not brief the worker, so a Decisions change that lands before or during it is answered by the worker round after it. Built on `pool-fixture.ts` as `pool-decisions-change.test.ts` is: a finished
 * run NBF-1 holding pull request 1, briefed with `BEFORE`, whose ticket the tracker says is `AFTER` once a test changes it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { DECISIONS_CHANGED } from "../../decisions/decisions-change.ts";
import { DECISIONS_ROUND_FILE } from "../../decisions/decisions-files.ts";
import { poolFixture } from "../pool-fixture.ts";
import { settled } from "../standoff/pool-standoff-fixture.ts";
import { capDecided, capPlannerRound } from "../../queue/queue-cap.ts";
import { isPlannersRound } from "../../queue/queue-decisions.ts";
import { type Entry, type Outcome, type Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { plannerDecided, standoffRound } from "../../queue/queue-standoff.ts";
import { respond } from "../../queue/queue-transitions.ts";
import type { TicketSource } from "../../ticket-source/source.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import type { QueueChange } from "../pool-state.types.ts";
import type { RoundMark, WorkerRoundBrief } from "./pool-planner-round-decisions.types.ts";
import { ticketReadOf } from "../../ticket-source/ticket-read.ts";

const REPO = "a11ign/nbl-ui-netbox";
const MIN = 60_000;
const BODY = "Closes NBF-1\n\n## Outside-Region\n\nnone\n";
const BEFORE = "Rework the merge flow.\n\n## Done-when\n\n- it merges\n\n## Decisions (the chairman, 2026-10-24)\n\n- Keep the ruleset.\n";
const NEW_LINE = "- Private repositories get a merge bot, not a ruleset.";
const AFTER = `${BEFORE}\n## Decisions (the chairman, 2026-10-26)\n\n${NEW_LINE}\n`;
const DECISIONS_HEADING = "## Decisions (the chairman, 2026-10-26)";

const clock = { ms: 0 };

/** A finished run NBF-1 holding pull request 1, briefed with `BEFORE`, over a tracker that reads `text.description`, which starts as `BEFORE`. */
function finishedRun() {
  clock.ms = 30 * MIN;
  const text = { description: BEFORE };
  const fake = createFakeTracker([fakeTicket("NBF-1", { description: BEFORE })]);
  const tracker: TicketSource = {
    ...fake,
    read: async (key) => { const held = await fake.read(key); return held === null ? null : { ...held, description: text.description }; },
    texts: async (keys) => new Map(keys.map((key) => [key, { description: text.description, updatedAt: "2026-10-26T21:30:34.076Z" }])),
  };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { drafts: false }, now: () => clock.ms, descriptions: { "NBF-1": BEFORE }, source: tracker });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: "h1", body: BODY, settled: true, trust: "inside" });
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15 * MIN, outcome, rounds: 1, briefedAgainst: ticketReadOf({ description: BEFORE }, 0) }] });
  const pool = fixture.restart({ codeHost: host });
  const entry = (): Entry => fixture.store.get().entries[0];
  return { fixture, pool, entry, text, dir: ticketDirectory(fixture.settings, "NBF-1") };
}

type Run = ReturnType<typeof finishedRun>;

const tickOnce = async (run: Run): Promise<void> => { clock.ms += MIN; await run.pool.tick(); await settled(); };
const change = (queue: Queue): Entry => queue.entries[0];

/** The planner's round of `run` ends: the run is finished again and `decide` records what its agent decided. */
const plannerEnds = (run: Run, decide: QueueChange): void => {
  const queue = run.fixture.store.get();
  run.fixture.store.set(decide({ ...queue, entries: [{ ...change(queue), phase: "finished", finishedAt: clock.ms }] }));
};

/** The worker round after `run`'s planner (its `brief` and Stop `mark`) opens with the change, leaves the mark, and took the Decisions place. */
function assertWorkerRoundAnswersChange(run: Run, { brief, mark }: Awaited<ReturnType<typeof workerRoundBrief>>): void {
  assert.equal(run.entry().phase, "running", "the worker round started");
  assert.equal(run.entry().decisions, true, "it took a Decisions round's place");
  assert.ok(brief.includes(DECISIONS_CHANGED), "its brief opens with the change");
  assert.ok(brief.includes(`+ ${NEW_LINE}`));
  assert.deepEqual(mark?.added, [DECISIONS_HEADING, NEW_LINE], "the Stop hook is left the new lines");
}

/** The board's watch reads the ticket for the worker round `run`'s planner's round led to, the round is prepared, and the brief and the Stop mark (`mark`) its agent is given are read. */
async function workerRoundBrief(run: Run): Promise<WorkerRoundBrief> {
  await run.pool.refreshTracker();
  await tickOnce(run);
  const brief = readFileSync(join(run.dir, "brief.md"), "utf8");
  const markFile = join(run.dir, DECISIONS_ROUND_FILE);
  return { brief, mark: existsSync(markFile) ? JSON.parse(readFileSync(markFile, "utf8")) as RoundMark : null };
}

const standoffOf = (url: string) => ({ url, head: "h1", review: "blocked", reasons: "blocked", reply: "no", decisions: null, stage: "open" as const });

/** The stand-off of `run` is opened, then routed to the planner. */
function standoffPlannerRound(run: Run): void {
  const queue = run.fixture.store.get();
  const first = change(queue);
  const url = first.outcome && "prs" in first.outcome ? first.outcome.prs[0].url : "";
  run.fixture.store.set({ ...queue, entries: [{ ...first, standoff: standoffOf(url) }] });
  run.fixture.store.set(standoffRound(run.fixture.store.get(), "NBF-1", { stage: "planner", feedback: "the re-reviewer is not convinced", now: clock.ms }));
}

test("HEY-195: a Decisions change that lands before a cap planner's round is prepared is still answered by the worker round after it", async () => {
  const run = finishedRun();
  run.fixture.store.set(capPlannerRound(run.fixture.store.get(), run.entry(), { feedback: "the reviewer asks again", now: clock.ms }));
  run.text.description = AFTER;
  await tickOnce(run);
  assert.equal(run.entry().capRound !== undefined, true, "the planner's round is the one prepared");
  assert.equal(run.entry().briefedAgainst?.description, BEFORE, "the planner's round did not brief the worker with the new text");
  plannerEnds(run, (queue) => capDecided(queue, "NBF-1", { decision: { decision: "round", reason: "answer it" }, now: clock.ms }));
  assertWorkerRoundAnswersChange(run, await workerRoundBrief(run));
});

test("HEY-195: a Decisions change that lands while a cap planner's round runs is not told to it, and the worker round after it opens with the change", async () => {
  const run = finishedRun();
  run.fixture.store.set(capPlannerRound(run.fixture.store.get(), run.entry(), { feedback: "the reviewer asks again", now: clock.ms }));
  await tickOnce(run);
  assert.equal(run.entry().phase, "running");
  const prompts = run.fixture.herdr.calls.length;
  run.text.description = AFTER;
  await run.pool.refreshTracker();
  assert.ok(readdirSync(run.dir).every((name) => !name.startsWith("ticket-changed-")), "no change file was written for the planner");
  assert.equal(run.fixture.herdr.calls.slice(prompts).some((arguments_) => arguments_.includes("prompt")), false, "and herdr was not prompted");
  assert.equal(run.entry().briefedAgainst?.description, BEFORE, "the worker's briefing is as it was");
  plannerEnds(run, (queue) => capDecided(queue, "NBF-1", { decision: { decision: "round", reason: "answer it" }, now: clock.ms }));
  assertWorkerRoundAnswersChange(run, await workerRoundBrief(run));
});

test("HEY-195: a Decisions change that lands before a stand-off planner's round is still answered by the stand-off worker round", async () => {
  const run = finishedRun();
  standoffPlannerRound(run);
  run.text.description = AFTER;
  await tickOnce(run);
  assert.equal(run.entry().standoff?.stage, "planner", "the planner's round is the one prepared");
  assert.equal(run.entry().briefedAgainst?.description, BEFORE);
  plannerEnds(run, (queue) => standoffRound(plannerDecided(queue, "NBF-1", { decision: { decision: "upheld", reason: "the worker is right" } as never, now: clock.ms }), "NBF-1", { stage: "worker", feedback: "the planner decided", now: clock.ms }));
  assertWorkerRoundAnswersChange(run, await workerRoundBrief(run));
  assert.equal(run.entry().standoff?.stage, "worker");
});

test("HEY-195: a plain review round still records what it briefed, and a running worker round is still told a change", async () => {
  const run = finishedRun();
  run.text.description = AFTER;
  run.fixture.store.set(respond(run.fixture.store.get(), "NBF-1", { now: clock.ms }));
  await tickOnce(run);
  assert.equal(run.entry().phase, "running");
  assert.equal(run.entry().briefedAgainst?.description, AFTER, "the worker round records the text it was briefed with");
  run.text.description = `${AFTER}\n- A later line.\n`;
  await run.pool.refreshTracker();
  assert.ok(existsSync(join(run.dir, "ticket-changed-1.md")), "and it is told of a later change");
});

test("HEY-195: isPlannersRound is true for a cap planner's and a stand-off planner's round, and false for a worker's round, a feedback round and a finished run", () => {
  const run = finishedRun();
  const base = run.entry();
  const pulls = [{ repo: "nbl-ui-netbox", url: "https://github.com/a11ign/nbl-ui-netbox/pull/1" }];
  const cap = change(capPlannerRound(run.fixture.store.get(), base, { feedback: "again", now: clock.ms }));
  assert.equal(isPlannersRound(cap), true);
  const planner = { ...base, review: pulls, feedback: "f", standoff: standoffOf(pulls[0].url) };
  assert.equal(isPlannersRound({ ...planner, standoff: { ...planner.standoff, stage: "planner" as const } }), true);
  assert.equal(isPlannersRound({ ...planner, standoff: { ...planner.standoff, stage: "worker" as const } }), false);
  assert.equal(isPlannersRound({ ...base, review: pulls, feedback: "f" }), false);
  assert.equal(isPlannersRound(base), false);
});
