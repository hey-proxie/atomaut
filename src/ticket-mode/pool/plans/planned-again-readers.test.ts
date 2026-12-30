/** HEY-587: the other readers of a plan, each over a ticket that holds two. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { stampedPlan } from "../../plan-claims/plan-stamp.ts";
import { writeStandoffPlanBrief } from "../../pool-prepare/planner-round-briefs.ts";
import { readPlanSteps } from "../../pool-ticket-text/pool-plan-steps.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { refreshPlannedSteps } from "../../queue/steps/queue-run-detail.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { descriptionHash } from "../../ticket-source/ticket-read.ts";
import { freeTheSlot, queuedBehind } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { FIT, FIT_AND_REPLAY, followed, PLAN_NAME, T09 } from "../fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import type { PoolContext } from "../pool-context.types.ts";
import type { TicketKey } from "./planned-again.types.ts";

const PULL = "https://github.com/o/r/pull/7";

/** A plan of `steps` numbered steps, stamped as read at `ticketRead`. */
const stamped = (steps: number, ticketRead: string): string =>
  stampedPlan(Array.from({ length: steps }, (_, index) => `## Step ${index + 1}: part\n\ntext\n`).join("\n"), { updatedAt: T09, ticketRead, hash: descriptionHash(FIT), files: [], description: FIT });

const OLDER = "2026-10-21T09:00:00.000Z";
const NEWER = "2026-10-21T10:00:00.000Z";

/** A finished run of ticket `key` whose partial pull request merged without saying how many steps there are. */
const mergedRun = (key: string): Entry =>
  ({ ticket: { key }, phase: "finished", partial: "more work", declared: {}, outcome: { kind: "ready-pr", prs: [{ repo: "o/r", url: PULL }] }, pullStates: { [PULL]: "merged" } }) as unknown as Entry;

/** The plan files each ticket holds, by name, with each one's text. */
const HELD: Readonly<Record<string, readonly (readonly [string, string])[]>> = { "NBF-1": [["a-plan.md", stamped(3, OLDER)], ["b-plan.md", stamped(2, NEWER)]], "NBF-2": [["notes.md", stamped(1, NEWER)]] };

/** A download of the {@link HELD} plans of ticket `key` into `directory`. */
const downloadHeld = async ({ key }: TicketKey, directory: string): Promise<string[]> => HELD[key].map(([name, text]) => {
  writeFileSync(join(directory, name), text);
  return join(directory, name);
});

/** A download the tracker refuses. */
const downloadRefused = async (): Promise<never> => { throw new Error("the tracker is down"); };

test("HEY-587: a merged partial pull request's steps are counted from the current plan, and a ticket with no plan file counts none", async () => {
  let queue = { entries: [mergedRun("NBF-1"), mergedRun("NBF-2")] } as unknown as Queue;
  const context = { settings: { plan: "plan", stateDir: temporaryDirectory("plan-steps-") }, store: { get: () => queue, set: (next: Queue) => { queue = next; } }, source: { download: downloadHeld } } as unknown as PoolContext;
  await readPlanSteps(context);
  assert.deepEqual(queue.entries.map(({ planSteps }) => planSteps), [2, 0]);
});

test("HEY-587: recorded steps are replaced only when they differ, and a run with none recorded is left", () => {
  const steps = [{ n: 1, title: "One" }];
  const queue = { entries: [{ ticket: { key: "NBF-1" }, plannedSteps: steps }, { ticket: { key: "NBF-2" } }] } as unknown as Queue;
  assert.equal(refreshPlannedSteps(queue, "NBF-1", [{ n: 1, title: "One" }]), queue);
  assert.equal(refreshPlannedSteps(queue, "NBF-2", steps), queue);
  assert.equal(refreshPlannedSteps(queue, "NBF-3", steps), queue);
  assert.deepEqual(refreshPlannedSteps(queue, "NBF-1", [{ n: 1, title: "Two" }]).entries[0].plannedSteps, [{ n: 1, title: "Two" }]);
});

test("HEY-587: a planner's round brief names the current plan alone, also when the plan cannot be downloaded again, and none where there is no plan", async () => {
  const settings = { plan: "plan", stateDir: temporaryDirectory("round-brief-") };
  const context = { settings, source: { download: downloadRefused } } as unknown as PoolContext;
  const briefWith = async (key: string, plans: Record<string, string>) => {
    const directory = ticketDirectory(settings as never, key);
    mkdirSync(join(directory, "paths"), { recursive: true });
    for (const [name, text] of Object.entries(plans)) writeFileSync(join(directory, "paths", name), text);
    await writeStandoffPlanBrief(context, {} as Entry, { ticket: { key, title: key, description: "", url: "https://linear.app/x" }, folder: directory, dir: directory, read: { description: FIT, updatedAt: T09, readAt: 0 }, notes: "", connectors: [] } as never);
    return readFileSync(join(directory, "brief.md"), "utf8");
  };
  const brief = await briefWith("NBF-1", { "a-plan.md": stamped(1, NEWER), "b-plan.md": stamped(1, OLDER) });
  assert.ok(brief.includes("`a-plan.md`") && !brief.includes("`b-plan.md`"), brief);
  assert.match(await briefWith("NBF-2", {}), /The board found no plan file/);
});

test("HEY-587: the current plan is detached last, whatever order its stamp lists the plans in", async () => {
  const world = followed(["NBF-1", "NBF-2"]);
  const gone = "NBF-2-0002-plan-gone.md";
  world.files.get("NBF-2")?.set(PLAN_NAME("NBF-2"), stampedPlan("# Fit\n", { updatedAt: T09, hash: descriptionHash(FIT), files: [PLAN_NAME("NBF-2"), gone], description: FIT }));
  const made = await queuedBehind(world);
  world.edit("NBF-2", FIT_AND_REPLAY);
  await made.pool.refreshTracker();
  await freeTheSlot(made);
  assert.deepEqual(world.detached, [{ key: "NBF-2", titles: [gone, PLAN_NAME("NBF-2")] }]);
});
