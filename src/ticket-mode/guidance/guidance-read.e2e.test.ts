import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { BatchBriefGiven } from "../pool-prepare/pool-prepare.types.ts";
import { writeBatchBrief } from "../pool-prepare/pool-prepare/batch-brief.ts";
import { briefGuidance } from "../pool-prepare/pool-prepare/brief-guidance.ts";
import { briefOf } from "../pool-reviewers/review-brief.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import type { StartedBrief } from "./guidance.types.ts";
import { checkoutWith, guidedCheckout, plainCheckout } from "./guidance-checkout.test.support.ts";

const TICKET = { key: "NBF-1", title: "A list", description: "", url: "https://linear.app/x/NBF-1", branch: "nbf-1", status: "Todo", statusOrder: 0, team: "NBF", project: null, priority: 0, parent: null };

/** As much of the pool as a review brief and a batch brief read, its one clone `app` at `clone`, with no run holding any pull request. */
const poolContext = (clone: string): PoolContext =>
  ({ settings: { clones: { app: clone }, stateDir: temporaryDirectory("guidance-state-"), lessons: false, connectors: [], plan: null, brief: null }, now: () => 0, store: { get: () => ({ entries: [] }), set: () => {} }, deps: {} }) as unknown as PoolContext;

const PLANNER = { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "Run the planner with: unattended: plan {key} into {dir}", state: "Planned" } };

test("HEY-638: a worker and a planner run started by the board have their repository's guidance in their briefs, and none without .atomaut", async () => {
  const [guidedClone, plainClone] = [guidedCheckout(), plainCheckout()];
  for (const plan of [false, true]) await assertBriefs(guidedClone, plainClone, { plan });
  const context = poolContext(guidedClone);
  const review = await briefOf(context, "https://github.com/o/app/pull/7", { view: { body: "" } } as unknown as ReviewState);
  assert.ok(review.guidance?.includes("> Keep it plain."), review.guidance);
  const elsewhere = await briefOf(context, "https://github.com/o/other/pull/7", { view: { body: "" } } as unknown as ReviewState);
  assert.equal("guidance" in elsewhere, false);
  const batch = await writtenBatchBrief(context);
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

/** The brief the board writes, over `context`, for a batch of one ticket planned for `app`, as its run folder holds it. */
async function writtenBatchBrief(context: PoolContext): Promise<string> {
  const directory = temporaryDirectory("guidance-batch-");
  await writeBatchBrief({ context, members: [{ plannedRepo: "app", ticket: TICKET } as unknown as Entry], tickets: [{ ticket: TICKET, attachments: [], parent: null, read: { updatedAt: null, hash: "", description: "", readAt: 0 } }], dir: directory, planner: { run: "plan", state: "Planned" } } as unknown as BatchBriefGiven);
  return readFileSync(join(directory, BRIEF_FILE), "utf8");
}

test("HEY-638: a ticket's labels scope the decisions its brief carries, and one due for review today still counts", async () => {
  const context = poolContext(checkoutWith({ ".atomaut/decisions/ui.md": "---\nid: UI\ntitle: Paged\nstatus: accepted\nquestion: Page or scroll?\nsource: https://linear.app/x/NBF-1\ndate: 1969-12-01\ndecided-by: owner\nreview-by: 1970-01-01\nscope:\n  labels: [ui]\n---\nPage it.\n" }));
  const labelled = { ...TICKET, labels: [{ name: "ui", group: null }] };
  const carried = await briefGuidance(context, ["app"], [labelled]);
  assert.ok(carried.includes("> Page it."), carried);
  assert.equal(await briefGuidance(context, ["app"], [TICKET, undefined]), "");
});
