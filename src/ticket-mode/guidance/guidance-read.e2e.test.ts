import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { batchBrief } from "../pool-prepare/pool-prepare/planner-brief.ts";
import type { BatchBriefTextGiven } from "../pool-prepare/pool-prepare/planner-brief.types.ts";
import { briefOf } from "../pool-reviewers/review-brief.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import type { StartedBrief } from "./guidance.types.ts";
import { guidedCheckout, plainCheckout } from "./guidance-checkout.test.support.ts";

const TICKET = { key: "NBF-1", title: "A list", description: "", url: "https://linear.app/x/NBF-1", branch: "nbf-1", status: "Todo", statusOrder: 0, team: "NBF", project: null, priority: 0, parent: null };

/** As much of the pool as a review brief and a batch brief read, its one clone `app` at `clone`, with no run holding any pull request. */
const poolContext = (clone: string): PoolContext =>
  ({ settings: { clones: { app: clone }, stateDir: temporaryDirectory("guidance-state-"), lessons: false, connectors: [], plan: null }, now: () => 0, store: { get: () => ({ entries: [] }) } }) as unknown as PoolContext;

const PLANNER = { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "Run the planner with: unattended: plan {key} into {dir}", state: "Planned" } };

test("HEY-638: a worker and a planner run started by the board have their repository's guidance in their briefs, and none without .atomaut", async () => {
  const [guidedClone, plainClone] = [guidedCheckout(), plainCheckout()];
  for (const plan of [false, true]) await assertBriefs(guidedClone, plainClone, { plan });
  const context = poolContext(guidedClone);
  const review = await briefOf(context, "https://github.com/o/app/pull/7", { view: { body: "" } } as unknown as ReviewState);
  assert.ok(review.guidance?.includes("> Keep it plain."), review.guidance);
  const elsewhere = await briefOf(context, "https://github.com/o/other/pull/7", { view: { body: "" } } as unknown as ReviewState);
  assert.equal("guidance" in elsewhere, false);
  const batch = await batchBrief(context, { members: [{ plannedRepo: "app" } as unknown as Entry], tickets: [{ ticket: TICKET, attachments: [], parent: null }], planner: { run: "plan", state: "Planned" }, dir: "/r", planDir: "/p", claims: [], uncloned: [] } as unknown as BatchBriefTextGiven);
  assert.ok(batch.includes("> Keep it plain."), batch);
});

/** A `run` started on `guidedClone` has the guidance in its brief, and one on `plainClone` has no section. */
async function assertBriefs(guidedClone: string, plainClone: string, run: StartedBrief): Promise<void> {
  const [guided, plain] = [await startedBrief(guidedClone, run), await startedBrief(plainClone, run)];
  assert.ok(guided.includes("## Project guidance") && guided.includes("> Keep it plain."), guided);
  assert.equal(guided.includes("REWRITTEN") || plain.includes("Project guidance"), false);
}

/** The brief the run of a pool's one ticket was given, its one clone at `clone`: a planner's when `plan` is set. */
async function startedBrief(clone: string, { plan = false }: StartedBrief = {}): Promise<string> {
  const made = poolFixture({ keys: ["NBF-1"], clones: { app: clone }, ...(plan && { tickets: PLANNER, planFirst: ["NBF-1"] }) });
  await made.pool.tick();
  return readFileSync(join(ticketDirectory(made.settings, "NBF-1"), BRIEF_FILE), "utf8");
}
