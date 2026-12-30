/** A batch of four tickets whose planner asked a person two questions. */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { TicketSource } from "../../../../plugins/contracts/tracker.types.ts";
import { batchDirectory, batchFolder, herdrName } from "../../pool.ts";
import { settled, setup } from "../run-setup-fixture.test.support.ts";
import { source } from "../run-setup-fixture/default-tracker.test.support.ts";
import { BATCH, BATCH_PLANNER, put } from "../run-setup-fixture/planner-settings.test.support.ts";
import type { BatchSessionMade, WhileWorking } from "./batch-with-questions.test.support.types.ts";

const BATCH_KEYS = ["NBF-1", "NBF-2", "NBF-3", "NBF-4"];

/**
 * The person answers NBF-3's question in the batch's terminal: its agent works (the tickets it holds resume together, checked by `whileWorking`), then replaces the QUESTION.md with a plan,
 * writes `order` and its outcome again, and goes idle.
 * @param made the batch's setup, from `batchWithQuestions`
 * @param order the order the person's agent writes
 * @param whileWorking the check run while the tickets resume
 */
export async function answerNbf3(made: Awaited<ReturnType<typeof batchWithQuestions>>, order: Record<string, unknown>, whileWorking: WhileWorking = () => {}) {
  const { status, pool, plan, dir: directory } = made;
  status.set(herdrName(BATCH), "working");
  await pool.tick();
  whileWorking();
  answeredPlan(plan, directory, order);
  status.set(herdrName(BATCH), "idle");
  await pool.tick();
  await settled();
}

function answeredPlan(plan: string, directory: string, order: Record<string, unknown>) {
  rmSync(join(plan, "NBF-3", "QUESTION.md"));
  put(join(plan, "NBF-3", "NBF-3-0001-plan-layout.md"), "# Layout\n");
  put(join(plan, "order.json"), JSON.stringify(order));
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
}

/**
 * A batch of NBF-1..NBF-4 planned together whose run wrote `planned`: NBF-1 and NBF-2 have plans, and NBF-3 and NBF-4 each a QUESTION.md. The clock is real, so the pool
 * can tell what a person writes after the run parks from what it parked on. Returns the setup, with the tracker's log of what it attached and the order it recorded.
 * @param max the most runs the pool starts at once
 */
export async function batchWithQuestions(max = 1) {
  const tracker = batchTracker();
  const made = setup({ max, keys: BATCH_KEYS, tickets: BATCH_PLANNER, source: tracker.tracker, planFirst: BATCH_KEYS, batch: true, now: Date.now });
  await made.pool.tick();
  const directory = batchDirectory(made.settings, BATCH);
  const plan = join(directory, "plan");
  writeBatchPlannerFiles(plan, directory);
  made.status.set(herdrName(BATCH), "idle");
  await made.pool.tick();
  await settled();
  return { ...made, ...tracker, dir: directory, plan };
}

function writeBatchPlannerFiles(plan: string, directory: string) {
  put(join(plan, "NBF-1", "NBF-1-0001-plan-libs.md"), "# Libs\n");
  put(join(plan, "NBF-2", "NBF-2-0001-plan-netbox.md"), "# Netbox\n");
  put(join(plan, "NBF-3", "QUESTION.md"), "Which layout does the design mean?");
  put(join(plan, "NBF-4", "QUESTION.md"), "Which of the two repositories?");
  put(join(plan, "order.json"), JSON.stringify({ "NBF-1": { repo: "nbl-ui-platform-libs", after: [] }, "NBF-2": { repo: "nbl-ui-netbox", after: ["NBF-1"] }, "NBF-3": { repo: null, after: [] }, "NBF-4": { repo: null, after: [] } }));
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
}
/**
 * A tracker that takes plans and records the blockers the board adds, reading them back as Linear would.
 * @param base the tracker the batch's reads fall back to
 */
export function batchTracker(base: TicketSource = source) {
  const attached: string[] = [];
  const relations = new Map<string, string[]>();
  const tracker: TicketSource = {
    ...base,
    attachPlan: async (key) => { attached.push(key); return null; },
    addBlockers: async (key, blockerKeys) => { relations.set(key, [...(relations.get(key) ?? []), ...blockerKeys]); },
    blockers: async (keys) => new Map(keys.map((key) => [key, (relations.get(key) ?? []).map((blocker) => ({ key: blocker, state: "unstarted", status: "Planned", pulls: {} }))])),
  };
  return { tracker, attached, relations };
}

/** A batch with questions, room for every run, its saved session on disk, and its pane closed by the person: tickets NBF-3 and NBF-4 are finished and Talk is offered on them. */
export async function batchToTalkTo() {
  const made = await batchWithQuestions(4);
  saveBatchSession(made);
  await made.pool.close("NBF-3");
  made.status.delete(herdrName(BATCH));
  return made;
}

/**
 * Writes the transcript of the batch's session, where Claude Code files a session that ran in the batch's folder, so a talk session can resume it.
 * @param made the batch's setup
 * @param made.root the folder the session's transcript is written under
 * @param made.settings the settings of the batch's run
 * @param id the session's id
 */
function saveBatchSession(made: BatchSessionMade, id = "session-batch") {
  const folder = batchFolder(made.settings, BATCH);
  const project = join(made.root, "transcripts", folder.replaceAll(/[^A-Za-z0-9]/g, "-"));
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${id}.jsonl`), `{"cwd":${JSON.stringify(folder)}}\n`);
}
