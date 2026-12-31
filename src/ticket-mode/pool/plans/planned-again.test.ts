/** HEY-587: a ticket planned again is read from its current plan, whatever the two plans are called. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parsePaths } from "../../plan-claims/overlap.ts";
import { parseStamp, stampedPlan } from "../../plan-claims/plan-stamp.ts";
import { briefOf } from "../../pool-reviewers/review-brief.ts";
import { copyRefusedPlan } from "../../pool-settle/pool-replan-once.ts";
import { pauseQueue, resumeQueue } from "../../queue/queue-transitions.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { descriptionHash } from "../../ticket-source/ticket-read.ts";
import { freeTheSlot, queuedBehind } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { FIT, FIT_AND_REPLAY, followed, T09 } from "../fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import { settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { PLANNER } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";
import type { PoolContext } from "../pool-context.types.ts";
import type { LeftRun } from "./planned-again.types.ts";

const PULL = "https://github.com/o/r/pull/7";
const PLAN_NAMED = { plan: "plan" };

/** A two-step plan whose first step, decision and path carry `word`. */
const planSaying = (word: string): string =>
  `# Plan\n\n## Approach\n\nDo it.\n\n## Key decisions\n\n- The ${word} way.\n\n## Step 1: The ${word} step\n\nText of the ${word} step.\n\n## Step 2: The last step\n\nText.\n\n## Paths\n\n- \`nbl-ui-netbox:src/${word}.ts\`\n`;

const listed = (folder: string): string[] => (existsSync(folder) ? readdirSync(folder) : []);

/** NBF-1 planned as `first`, its ticket edited, and planned again as `second`, then worked. */
async function plannedTwice(first: string, second: string) {
  const world = followed(["NBF-1"]);
  let time = Date.UTC(2026, 9, 21, 12, 0, 0);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], now: () => (time += 1000) });
  await made.pool.tick();
  made.store.set(pauseQueue(made.store.get()));
  await planAs(made, first, "old");
  world.edit("NBF-1", FIT_AND_REPLAY);
  await made.pool.refreshTracker();
  made.store.set(resumeQueue(made.store.get()));
  await made.pool.tick();
  await settled();
  await planAs(made, second, "new");
  return made;
}

/** The planning run of NBF-1 in `made` writes `name` with `word`'s plan and ends `planned`. */
async function planAs(made: ReturnType<typeof setup>, name: string, word: string) {
  const directory = ticketDirectory(made.settings, "NBF-1");
  writeFileSync(join(directory, "plan", name), planSaying(word));
  await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
}

async function assertReadsTheNewPlan(made: ReturnType<typeof setup>) {
  const brief = await reviewBriefOf(made);
  assert.match(brief.step?.section ?? "", /Text of the new step\./);
  assert.equal(brief.planDecisions, "## Key decisions\n\n- The new way.");
  assert.deepEqual(made.entry("NBF-1").plannedSteps?.map(({ title }) => title), ["The new step", "The last step"]);
}

/** What the reviewer of a pull request of NBF-1 in `made` that finishes step 1 is briefed with. */
async function reviewBriefOf(made: ReturnType<typeof setup>) {
  const entry = { ...made.entry("NBF-1"), review: [{ repo: "r", url: PULL }] };
  const context = { now: () => 0, settings: made.settings, store: { get: () => ({ entries: [entry] }) } } as unknown as PoolContext;
  return briefOf(context, PULL, { view: { body: "Refs NBF-1\n\nPartial: step 1 of 2" } } as unknown as ReviewState);
}

for (const [order, first, second] of [["first", "NBF-1-0001-plan-a.md", "NBF-1-0001-plan-b.md"], ["last", "NBF-1-0001-plan-b.md", "NBF-1-0001-plan-a.md"]]) {
  test(`HEY-587: a ticket planned twice, the old name sorting ${order}: the reviewer's brief, the steps and the decisions come from the new plan`, async () => {
    const made = await plannedTwice(first, second);
    await assertReadsTheNewPlan(made);
    const directory = ticketDirectory(made.settings, "NBF-1");
    assert.deepEqual(listed(join(directory, "paths")).map((name) => name.replace(/^attachment-\d+-/, "")), [second]);
    assert.ok(listed(join(directory, "previous-plan")).includes(first));
  });
}

/** A plan for `word`, stamped as read at `ticketRead`. */
const stampedSaying = (word: string, ticketRead: string): string =>
  stampedPlan(planSaying(word), { updatedAt: T09, ticketRead, hash: descriptionHash(FIT), files: [], description: FIT });

/** NBF-1 running, with both plans in its `paths/` and the old one's steps recorded, as a board before HEY-587 left it; `over` changes its run, and `tickets` the machine's ticket settings. */
async function leftWithTwoPlans({ over = {}, tickets = PLAN_NAMED }: LeftRun = {}) {
  const made = setup({ max: 1, keys: ["NBF-1"], tickets, source: followed(["NBF-1"]).tracker });
  await made.pool.tick();
  await made.pool.tick();
  await settled();
  assert.equal(made.entry("NBF-1").phase, "running");
  const paths = join(ticketDirectory(made.settings, "NBF-1"), "paths");
  mkdirSync(paths, { recursive: true });
  writeFileSync(join(paths, "attachment-1-NBF-1-0001-plan-a.md"), stampedSaying("old", "2026-10-21T09:00:00.000Z"));
  writeFileSync(join(paths, "attachment-1-NBF-1-0001-plan-b.md"), stampedSaying("new", "2026-10-21T10:00:00.000Z"));
  const queue = made.store.get();
  const plannedSteps = [{ n: 1, title: "The old step" }, { n: 2, title: "The last step" }];
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, plannedSteps, currentStep: 2, ...over })) });
  return made;
}

test("HEY-587: a ticket already holding both plans on disk is read from the current one after the update, with no hand step", async () => {
  const made = await leftWithTwoPlans();
  await made.restart().tick();
  await settled();
  await assertReadsTheNewPlan(made);
  assert.equal(made.entry("NBF-1").currentStep, 2, "the step the run is on is kept");
});

test("HEY-587: the recorded steps of a plan that numbers none are removed, and those of an unreadable or missing plan are kept", async () => {
  const numberless = await leftWithTwoPlans();
  const paths = join(ticketDirectory(numberless.settings, "NBF-1"), "paths");
  writeFileSync(join(paths, "attachment-1-NBF-1-0001-plan-b.md"), stampedPlan("# Plan\n", { updatedAt: T09, ticketRead: "2026-10-21T11:00:00.000Z", hash: descriptionHash(FIT), files: [], description: FIT }));
  await numberless.restart().tick();
  assert.equal(numberless.entry("NBF-1").plannedSteps, undefined);
  const unreadable = await leftWithTwoPlans();
  mkdirSync(join(ticketDirectory(unreadable.settings, "NBF-1"), "paths", "NBF-1-0001-plan-c.md"));
  const gone = await leftWithTwoPlans({ over: { plannedSteps: [{ n: 1, title: "Kept" }] } });
  const gonePaths = join(ticketDirectory(gone.settings, "NBF-1"), "paths");
  const held = listed(gonePaths);
  for (const name of held) writeFileSync(join(gonePaths, name), "x".repeat(1_000_001));
  for (const made of [unreadable, gone]) await made.restart().tick();
  assert.equal(unreadable.entry("NBF-1").plannedSteps?.[0].title, "The old step");
  assert.equal(gone.entry("NBF-1").plannedSteps?.[0].title, "Kept");
});

test("HEY-587: the steps are refreshed once for each board start, and a planning run's are left", async () => {
  const made = await leftWithTwoPlans();
  const restarted = made.restart();
  await restarted.tick();
  const queue = made.store.get();
  made.store.set({ ...queue, entries: queue.entries.map((entry) => ({ ...entry, plannedSteps: [{ n: 1, title: "Written since" }] })) });
  await restarted.tick();
  assert.equal(made.entry("NBF-1").plannedSteps?.[0].title, "Written since");
  const planning = await leftWithTwoPlans({ over: { plan: { model: "opus", effort: "max" } }, tickets: PLANNER });
  await planning.restart().tick();
  assert.equal(planning.entry("NBF-1").plannedSteps?.[0].title, "The old step");
});

test("HEY-587: the queued run's paths come from the current plan alone", async () => {
  const world = followed(["NBF-1", "NBF-2"]);
  world.files.get("NBF-2")?.set("NBF-2-0001-plan-a.md", stampedSaying("old", "2026-10-21T09:00:00.000Z"));
  world.files.get("NBF-2")?.set("NBF-2-0001-plan-b.md", stampedSaying("new", "2026-10-21T10:00:00.000Z"));
  const made = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: PLAN_NAMED, source: world.tracker });
  await made.pool.tick();
  await settled();
  assert.deepEqual(made.entry("NBF-2").paths, parsePaths(planSaying("new")));
});

test("HEY-587: a re-plan after an amendment detaches both stamped plans, the current one last, and leaves a person's unstamped one", async () => {
  const world = followed(["NBF-1", "NBF-2"]);
  const [original, amended, unstamped] = ["NBF-2-0001-plan-fit.md", "attachment-1-NBF-2-0001-plan-fit.md", "NBF-2-0001-plan-notes.md"];
  const stampedAs = (name: string, ticketRead: string) => stampedPlan(planSaying(name === amended ? "new" : "old"), { updatedAt: T09, ticketRead, hash: descriptionHash(FIT), files: [name], description: FIT });
  world.files.get("NBF-2")?.set(amended, stampedAs(amended, "2026-10-21T10:00:00.000Z"));
  world.files.get("NBF-2")?.set(original, stampedAs(original, "2026-10-21T09:00:00.000Z"));
  world.files.get("NBF-2")?.set(unstamped, "# A person's notes\n");
  const made = await queuedBehind(world);
  world.edit("NBF-2", FIT_AND_REPLAY);
  await made.pool.refreshTracker();
  await freeTheSlot(made);
  assert.deepEqual(world.detached, [{ key: "NBF-2", titles: [original, amended] }]);
  assert.deepEqual(world.files.get("NBF-2")?.keys().toArray(), [unstamped]);
  const previous = join(ticketDirectory(made.settings, "NBF-2"), "previous-plan");
  const brief = readFileSync(join(ticketDirectory(made.settings, "NBF-2"), "brief.md"), "utf8");
  for (const name of [original, amended]) assert.ok(existsSync(join(previous, name)) && brief.includes(`- \`${join(previous, name)}\``), name);
});

test("HEY-587: a second re-plan keeps the first plan in previous-plan", async () => {
  const made = await plannedTwice("NBF-1-0001-plan-a.md", "NBF-1-0001-plan-b.md");
  const directory = ticketDirectory(made.settings, "NBF-1");
  assert.deepEqual(listed(join(directory, "previous-plan")), ["NBF-1-0001-plan-a.md"]);
  made.store.set(pauseQueue(made.store.get()));
  copyRefusedPlan({ settings: made.settings } as unknown as PoolContext, "NBF-1", join(directory, "plan"));
  assert.deepEqual(listed(join(directory, "previous-plan")).toSorted((left, right) => left.localeCompare(right)), ["NBF-1-0001-plan-a.md", "NBF-1-0001-plan-b.md"]);
});

test("HEY-587: of two plan files a planner leaves, only the newer is stamped", async () => {
  const world = followed(["NBF-1"]);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"] });
  await made.pool.tick();
  made.store.set(pauseQueue(made.store.get()));
  const plan = join(ticketDirectory(made.settings, "NBF-1"), "plan");
  writeFileSync(join(plan, "NBF-1-0001-plan-a.md"), planSaying("old"));
  writeFileSync(join(plan, "NBF-1-0001-plan-b.md"), planSaying("new"));
  utimesSync(join(plan, "NBF-1-0001-plan-a.md"), 60, 60);
  await endWith(made, { dir: ticketDirectory(made.settings, "NBF-1"), name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
  assert.equal(parseStamp(world.files.get("NBF-1")?.get("NBF-1-0001-plan-a.md") ?? ""), null);
  assert.notEqual(parseStamp(world.files.get("NBF-1")?.get("NBF-1-0001-plan-b.md") ?? ""), null);
});
