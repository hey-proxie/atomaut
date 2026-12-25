// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a sweep over a hand-made context, with a code host that lists nothing and a gate that was never loaded in this file
import { test } from "node:test";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ReviewBrief, Reviewer } from "../../plugins/contracts/reviewer.types.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { adoptRememberedReviewers, briefOf, rememberReviewers, reviewNewHeads } from "./pool-reviewers.ts";
import { loadReviewerGate, readReviewerMemory, reviewerMemoryPath, writeReviewerMemory } from "../reviewer-port/reviewer-port.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { escalationList } from "../decisions/escalation.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { AsyncAct, Undo, NoSettings } from "./pool-reviewers.types.ts";
import assert from "node:assert/strict";

/** Run `act` with stderr captured, and return the lines it wrote. */
async function captureStderr(act: AsyncAct): Promise<string[]> {
  const written: string[] = [];
  await runThenRestore(act, redirectStderr(written));
  return written;
}

async function runThenRestore(act: AsyncAct, restore: Undo): Promise<void> {
  try {
    await act();
  } finally {
    restore();
  }
}

function redirectStderr(written: string[]): Undo {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((line: string) => { written.push(line); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

async function briefWithStderrRedirected(context: PoolContext, written: string[]): Promise<ReviewBrief> {
  const restore = redirectStderr(written);
  try {
    return await briefOf(context, HELD_PR, state);
  } finally {
    restore();
  }
}

test("A11-161: where the gate does not load, a sweep with reviews required and the reviewer off says once that the pull requests cannot be listed, lists none, and keeps showing the runs' own", async () => {
  const context = { reviewer: undefined, reviewerState: "off-required", codeHost: createFakeCodeHost(), offPulls: new Set<string>(), refusedHeads: new Set<string>(), settings: { clones: {} } } as unknown as PoolContext;
  const said = await captureStderr(async () => {
    for (let sweep = 0; sweep < 3; sweep += 1) await reviewNewHeads(context);
  });
  assert.equal(said.filter((line) => /cannot be listed for the board/.test(line)).length, 1, "said once, across three sweeps");
  assert.deepEqual([...context.offPulls], [], "nothing was listed");
});

const HELD_PR = "https://github.com/o/r/pull/7";
const DESCRIPTION = "## Problem\n\nThe policy must reach the second repository.\n\nThis step widens the policy by the chairman's decision on 2026-10-24.\n\n## Done-when\n\n### Before merge\n\n- applied";
const holding = (description: string): PoolContext => ({ settings: { plan: null, stateDir: temporaryDirectory("brief-held-") }, store: { get: () => ({ entries: [{ ticket: { key: "A11-203", description }, review: [{ repo: "r", url: HELD_PR }] } as unknown as Entry] }) } }) as unknown as PoolContext;
const state = { view: { body: "" } } as unknown as ReviewState;

test("A11-213: a brief carries the decisions of the ticket whose run holds the pull request, with its Done-when", async () => {
  const brief = await briefOf(holding(DESCRIPTION), HELD_PR, state);
  assert.equal(brief.decisions, "This step widens the policy by the chairman's decision on 2026-10-24.");
  assert.match(brief.doneWhen ?? "", /^## Done-when/);
});

test("HEY-302: a ticket with only an Acceptance section sends its reviewer that section", async () => {
  const brief = await briefOf(holding("## Problem\n\nA problem.\n\n## Acceptance\n\n- every form is still held"), HELD_PR, state);
  assert.equal(brief.doneWhen, "## Acceptance\n\n- every form is still held");
});

test("A11-213: a ticket with no decision, and a pull request no run holds, give a brief with none", async () => {
  assert.deepEqual(await briefOf(holding("## Problem\n\nA problem."), HELD_PR, state), { doneWhen: null });
  assert.deepEqual(await briefOf(holding(DESCRIPTION), "https://github.com/o/r/pull/8", state), { doneWhen: null }, "one a person opened has no ticket to quote");
});

const CLOSED_COMMIT = "a".repeat(40);

/** A context whose run holds the pull request, with a record of closed pull request #14 that held one commit and one file in the ticket's folder, and a record of #15 that held nothing. */
function holdingWithClosedWork(): PoolContext {
  const context = holding(DESCRIPTION);
  const directory = join(ticketDirectory(context.settings, "A11-203"), "closed-pulls");
  mkdirSync(directory, { recursive: true });
  const base = { url: "https://github.com/o/r/pull/14", base: "main", branch: "admin/a11-229-x", head: CLOSED_COMMIT };
  writeFileSync(join(directory, "o-r-14.json"), JSON.stringify({ kind: "unique", number: 14, ...base, commits: [{ sha: CLOSED_COMMIT, subject: "feat: refuse unknown options" }], files: ["src/check-report.ts"], filesComplete: true }));
  writeFileSync(join(directory, "o-r-15.json"), JSON.stringify({ kind: "none", number: 15, ...base, url: "https://github.com/o/r/pull/15" }));
  return context;
}

test("A11-249: a brief carries the closed work of the ticket's earlier pull requests, one line per commit and file, and leaves out a pull request that held nothing", async () => {
  const brief = await briefOf(holdingWithClosedWork(), HELD_PR, state);
  const closedWork = brief.closedWork ?? "";
  assert.ok(closedWork.includes(`- commit ${CLOSED_COMMIT} feat: refuse unknown options`) && closedWork.includes("- file src/check-report.ts") && closedWork.includes("work not on main"), closedWork);
  assert.ok(!closedWork.includes("#15"), "a record of kind none asks for no account");
});

test("A11-249: a ticket with no closed work gives a brief with no closedWork key", async () => {
  assert.equal("closedWork" in await briefOf(holding(DESCRIPTION), HELD_PR, state), false);
});

const PLAN = "# Plan\n\n## Approach\n\nDo it.\n\n## Decisions made without a person\n\n- Product: the pill says Held. Reason: the board's word for it.\n\n## Paths\n\n- `atomaut:src/a.ts`\n";

/**
 * A context whose run holds the pull request, on a machine that names its plan files, with the plan files `plans` (name to text) in the run's `paths` folder.
 * @param description the ticket's description
 * @param plans the plan files, by file name, with each one's text
 */
function holdingWithPlan(description: string, plans: Record<string, string>): PoolContext {
  const settings = { plan: "plan", stateDir: temporaryDirectory("brief-plan-") };
  const directory = join(ticketDirectory(settings as never, "A11-203"), "paths");
  mkdirSync(directory, { recursive: true });
  for (const [name, text] of Object.entries(plans)) writeFileSync(join(directory, name), text);
  return { ...holding(description), settings } as unknown as PoolContext;
}

test("A11-257: a brief carries the decisions of the plan the run holds, with the escalation list, beside the ticket's own", async () => {
  const brief = await briefOf(holdingWithPlan(DESCRIPTION, { "A11-203-0001-plan-x.md": PLAN }), HELD_PR, state);
  assert.equal(brief.planDecisions, "## Decisions made without a person\n\n- Product: the pill says Held. Reason: the board's word for it.");
  assert.equal(brief.escalation, escalationList());
  assert.equal(brief.decisions, "This step widens the policy by the chairman's decision on 2026-10-24.", "the ticket's decisions stay their own field, so the reviewer can rank them first");
});

test("A11-257: a plan that records no decision, no plan file, and a pull request no run holds, add nothing to the brief", async () => {
  const bare = "# Plan\n\n## Approach\n\nDo it.\n";
  assert.deepEqual(await briefOf(holdingWithPlan("## Problem\n\nA problem.", { "A11-203-0001-plan-x.md": bare }), HELD_PR, state), { doneWhen: null });
  assert.deepEqual(await briefOf(holdingWithPlan("## Problem\n\nA problem.", {}), HELD_PR, state), { doneWhen: null });
  assert.deepEqual(await briefOf(holdingWithPlan("## Problem\n\nA problem.", { "A11-203-0001-plan-x.md": PLAN }), "https://github.com/o/r/pull/8", state), { doneWhen: null }, "one a person opened has no plan to quote");
});

test("A11-257: a plan the board cannot read is not a plan with no decisions: the brief says so, and the reviewer is not left to re-raise what the plan may have decided", async () => {
  const context = holdingWithPlan(DESCRIPTION, {});
  mkdirSync(join(ticketDirectory((context as unknown as NoSettings).settings, "A11-203"), "paths", "A11-203-0001-plan-x.md"));
  const written: string[] = [];
  const brief = await briefWithStderrRedirected(context, written);
  assert.match(brief.planDecisions ?? "", /^The board could not read this ticket's plan \(its plan file A11-203-0001-plan-x\.md could not be read/);
  assert.match(brief.planDecisions ?? "", /write a "Note \(not a finding\)" about it and approve on that point/);
  assert.equal(brief.escalation, escalationList(), "the list still goes with it");
  assert.ok(written.some((line) => /A11-203: .*so its reviewer is told the plan's decisions are unknown/.test(line)), written.join(""));
});

const SEAT = "reviewer-nbl-ui-netbox-1";

/** `reviewer`, recording in `heads` the head of each seat it starts. */
const recordingHeads = (reviewer: Reviewer, heads: Map<string, string>): Reviewer => ({
  ...reviewer,
  start: async (ref, brief, how) => {
    const started = await reviewer.start(ref, brief, how);
    if (!("refusal" in started)) heads.set(SEAT, ref.head);
    return started;
  },
});

/** A pool with the reviewer on, over one open green pull request, whose reviewer port records the head of each seat it starts, as the real port does. */
async function reviewingPool() {
  await loadReviewerGate();
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false } });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull("a11ign/nbl-ui-netbox", 1, { head: "h1", settled: true, trust: "inside" });
  const heads = new Map<string, string>();
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const pool = fixture.restart({ codeHost: host, reviewer: recordingHeads(reviewer, heads), reviewerHeads: heads });
  const file = reviewerMemoryPath(fixture.settings.stateDir);
  return { pool, heads, url, pull: host.pullAt(url)!, remembered: () => readReviewerMemory(file).memory };
}

test("HEY-341: the second head a seat reviews is remembered, in the pool and in its memory file", async () => {
  const run = await reviewingPool();
  await run.pool.reviewNewHeads();
  run.pull.head = "h2";
  await run.pool.reviewNewHeads();
  assert.equal(run.heads.get(SEAT), "h2", "the port's own map");
  assert.equal(run.remembered().heads.get(SEAT), "h2", "the file");
  assert.equal(typeof run.remembered().looks.get(`${run.url}@h2`)?.seat, "string", "and the look keeps the seat the reviewer was started in");
});

/** The parts of a pool that taking in and writing the reviewers' memory touch, over a file of its own. */
function remembering() {
  const context = { reviewerOn: true, reviewerFile: join(temporaryDirectory("heads-"), "reviewers.json"), reviewerFileHeads: new Map<string, string>(), reviewerDropped: new Set<string>(), reviewerStarted: new Set<string>(), reviewerRereviewed: new Set<string>(),
    reviewerMemory: readReviewerMemory("/nonexistent/reviewers.json").memory, now: () => 0 } as unknown as PoolContext;
  context.reviewerMemory.heads.set(SEAT, "h1");
  rememberReviewers(context);
  return context;
}

test("HEY-341: a head ticket:review wrote to the memory file is taken in", () => {
  const context = remembering();
  const written = readReviewerMemory(context.reviewerFile).memory;
  written.heads.set(SEAT, "h2");
  writeReviewerMemory(context.reviewerFile, written);
  adoptRememberedReviewers(context);
  assert.equal(context.reviewerMemory.heads.get(SEAT), "h2");
});

test("HEY-341: a seat the pool removed does not come back from the memory file", () => {
  const context = remembering();
  context.reviewerMemory.heads.delete(SEAT);
  rememberReviewers(context);
  assert.equal(context.reviewerMemory.heads.has(SEAT), false);
  assert.equal(readReviewerMemory(context.reviewerFile).memory.heads.has(SEAT), false);
});

test("HEY-397: a brief names the models that wrote the change, the run's own first and then its rounds'", async () => {
  const rounds = [{ startedAt: 1, endedAt: 2, outcome: "ready-pr", tokens: { "claude-opus-5-5": {}, sonnet: {} } }];
  const entry = { ticket: { key: "A11-203", description: DESCRIPTION }, model: "sonnet", outcomeRun: { since: 1, rounds }, review: [{ repo: "r", url: HELD_PR }] } as unknown as Entry;
  const context = { ...holding(DESCRIPTION), store: { get: () => ({ entries: [entry] }) } } as unknown as PoolContext;
  const brief = await briefOf(context, HELD_PR, state);
  assert.deepEqual(brief.authorModels, ["sonnet", "claude-opus-5-5"]);
});
