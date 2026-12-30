import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { cardNoteLines } from "../board-view/run-view/card-note.ts";
import { parseStamp, stampedPlan } from "../plan-claims/plan-stamp.ts";
import { FIT, followed, PLAN_NAME, T09 } from "../pool/fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import { settled, setup } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import { ticket } from "../pool/fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { PLANNER } from "../pool/fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { endWith } from "../pool/fixtures/tracker-and-writer-fixture.test.support.ts";
import { herdrName, ticketDirectory } from "../pool/pool.ts";
import { requeueFreshPlanner } from "../pool-settle/pool-replan-once.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { listEntry } from "../queue-view/queue-view.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import { branchWith, CLONE, FROM_THE_TOP, land, movedGit, PREDICT, REPO, SPLIT } from "./moved.test.support.ts";
import { MOVED_TTL_MS } from "./read.ts";
import type { Board, Made } from "./refresh.types.ts";

const KEYS = ["A11-1004", "A11-999"];
const planWith = (path: string): string => `# Fit\n\n## Approach\n\nFit it.\n\n## Paths\n\n- \`${REPO}:${path}\`\n`;
const PATHS: Readonly<Record<string, string>> = { "A11-1004": PREDICT, "A11-999": PREDICT };

/** A board where #343 has merged, with both tickets queued on plans written before it that name the old file. */
async function queuedAfterTheMerge() {
  const world = followed(KEYS);
  for (const key of KEYS) {
    const files = [PLAN_NAME(key)];
    present(world.files.get(key), "the files of each ticket in the world").set(PLAN_NAME(key), stampedPlan(planWith(PATHS[key]), { updatedAt: T09, hash: descriptionHash(FIT), files, description: FIT }));
  }
  const branch = branchWith(PREDICT, FROM_THE_TOP);
  land(branch, SPLIT);
  const made = setup({ max: 2, keys: KEYS, tickets: PLANNER, source: world.tracker, clones: { [REPO]: CLONE }, git: movedGit(branch) });
  await made.pool.tick();
  await settled();
  return { world, made };
}

/** The planner of `key`, on the board `made`, writes `plan` and ends; the board attaches it. */
async function planAgain(made: Made, key: string, plan: string) {
  const directory = ticketDirectory(made.settings, key);
  writeFileSync(join(directory, "plan", PLAN_NAME(key)), plan);
  for (const each of made.store.get().entries) if (each.ticket.key !== key && each.phase === "running") made.status.set(herdrName(each.ticket.key), "working");
  await endWith(made, { dir: directory, name: herdrName(key), outcome: { kind: "planned" } });
  await settled();
}

const replans = (made: Made, key: string): number => (made.store.get().runLog?.[key] ?? []).filter((event) => event.kind === "requeued" && event.why === "replan").length;
const briefOf = (made: Made, key: string): string => readFileSync(join(ticketDirectory(made.settings, key), "brief.md"), "utf8");

/** The planning run of `key` on `made` was queued once, briefed with #343, and its card says so. */
function assertToldOfTheSplit(made: Made, key: string) {
  assert.equal(replans(made, key), 1, key);
  const brief = briefOf(made, key);
  assert.ok(brief.includes(`- \`${REPO}:${PREDICT}\` was split or removed by #343 in \`${REPO}\` (commit 78d7c13de). It added`), key);
  assert.ok(brief.includes(`\`${REPO}:middleware/runtime/predictor/predictor.py\``), key);
  assert.ok(brief.includes("Steps already merged keep their numbers."), key);
  const card = cardNoteLines(listEntry(made.entry(key)), { queue: made.store.get(), publisher: undefined }, null);
  assert.ok(card.includes(`planning again: #343 moved ${PREDICT}`), card.join(" | "));
}

/** The run `key` of a board (`world`, `made`) was planned once, is at work on its new plan, and that plan's stamp says what it was told. */
function assertAtWorkOnTheNewPlan({ world, made }: Board, key: string) {
  const { plan, movedFor, movedPaths, phase } = made.entry(key);
  assert.equal(replans(made, key), 1, `${key} is not planned a second time`);
  assert.deepEqual([plan, movedFor, movedPaths], [undefined, undefined, undefined], key);
  assert.ok(["starting", "running"].includes(phase), `${key} is at work`);
  const ticketFiles = present(world.files.get(key), "the files of each ticket in the world");
  const planFile = present(ticketFiles.get(PLAN_NAME(key)), "the plan file of the ticket");
  const stamp = present(parseStamp(planFile), "the parsed plan stamp of the ticket");
  assert.deepEqual([stamp.told, stamp.ticketRead], [[`${REPO}:${PREDICT}@${SPLIT.commit}`], new Date(100).toISOString()], key);
}

test("HEY-444: each run whose plan names a split file is planned again once, briefed with the pull request, and its card says so", async () => {
  const { world, made } = await queuedAfterTheMerge();
  for (const key of KEYS) assertToldOfTheSplit(made, key);
  for (const key of KEYS) await planAgain(made, key, planWith(`middleware/runtime/predictor/${key}.py`));
  await made.pool.tick();
  await settled();
  for (const key of KEYS) assertAtWorkOnTheNewPlan({ world, made }, key);
});

test("HEY-444: a new plan that still names the old path means to create it: it is not planned a third time, and the path holds", async () => {
  const { made } = await queuedAfterTheMerge();
  for (const key of KEYS) await planAgain(made, key, planWith(PREDICT));
  await made.pool.tick();
  await settled();
  for (const key of KEYS) assert.equal(replans(made, key), 1, key);
  assert.equal(made.entry("A11-1004").movedPaths, undefined);
  assert.deepEqual(KEYS.map((key) => made.entry(key).phase === "queued"), [false, true], "the old name holds A11-999 behind A11-1004 again");
});

test("HEY-444: a start is planned again from the clone even when no pass had recorded the move", async () => {
  const world = followed(["A11-999"]);
  present(world.files.get("A11-999"), "the files of ticket A11-999").set(PLAN_NAME("A11-999"), stampedPlan(planWith(PREDICT), { updatedAt: T09, hash: descriptionHash(FIT), files: [PLAN_NAME("A11-999")], description: FIT }));
  const branch = branchWith();
  land(branch, SPLIT);
  const made = setup({ max: 1, keys: ["A11-999"], tickets: PLANNER, source: world.tracker, clones: { [REPO]: CLONE }, git: movedGit(branch) });
  await made.pool.tick();
  await settled();
  assert.equal(replans(made, "A11-999"), 1);
});

test("HEY-444: a next step, which keeps no stamp, is planned again from the one its plan holds", async () => {
  const world = followed(["A11-999"]);
  present(world.files.get("A11-999"), "the files of ticket A11-999").set(PLAN_NAME("A11-999"), stampedPlan(planWith(PREDICT), { updatedAt: T09, hash: descriptionHash(FIT), files: [PLAN_NAME("A11-999")], description: FIT }));
  const branch = branchWith();
  land(branch, SPLIT);
  const made = setup({ max: 1, keys: ["A11-999"], tickets: PLANNER, source: world.tracker, clones: { [REPO]: CLONE }, git: movedGit(branch) });
  const planRead = { updatedAt: T09 };
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, paths: [`${REPO}:${PREDICT}`], planRead })) });
  await made.pool.tick();
  await settled();
  assert.equal(replans(made, "A11-999"), 1);
  assert.deepEqual(world.detached.map(({ key }) => key), ["A11-999"]);
});

test("HEY-444: a re-plan the board refuses is planned again with the same moved files", () => {
  const moved = { from: `${REPO}:${PREDICT}`, to: null, pull: 343, commit: SPLIT.commit, at: SPLIT.at, added: [] };
  const queued = enqueue(emptyQueue(1), [ticket("A11-999")], { choice: { model: "opus", effort: "high" }, now: 1 });
  const entry = { ...queued.entries[0], phase: "finished" as const, outcome: { kind: "needs-human" as const, reason: "refused" }, plan: { model: "opus" as const, effort: "max" as const }, movedFor: [moved], movedTold: ["x@y"] };
  const again = requeueFreshPlanner({ ...queued, entries: [entry] }, "A11-999", { copies: [], refusal: "no", at: 2 }).entries[0];
  assert.deepEqual([again.phase, again.movedFor, again.movedTold], ["queued", [moved], ["x@y"]]);
});

test("HEY-444: a pass reads the moves beside it and stamps them on a run that is still waiting", async () => {
  const world = followed(KEYS);
  for (const key of KEYS) present(world.files.get(key), "the files of each ticket in the world").set(PLAN_NAME(key), stampedPlan(planWith(PREDICT), { updatedAt: T09, hash: descriptionHash(FIT), files: [PLAN_NAME(key)], description: FIT }));
  const branch = branchWith(PREDICT);
  let now = 100;
  const made = setup({ max: 1, keys: KEYS, tickets: PLANNER, source: world.tracker, clones: { [REPO]: CLONE }, git: movedGit(branch), now: () => now });
  await made.pool.tick();
  await settled();
  assert.equal(made.entry("A11-999").movedPaths, undefined);
  land(branch, SPLIT);
  now += MOVED_TTL_MS;
  await made.pool.tick();
  await settled();
  assert.equal(made.entry("A11-999").movedPaths?.[0].pull, 343);
});
