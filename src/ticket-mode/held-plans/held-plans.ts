// @ts-check

/**
 * A HELD PLAN (HEY-589) is the plan of a finished planning run, not a talk session, where the planner wrote `planned`, the board ended the run `needs-human`, and the plan's files are still on disk: in the ticket's `plan/`,
 * or in `plan/<KEY>/` of the batch's folder for a run planned in a batch. A retry of such a run either attaches the plan, when the ticket's new Decisions accept it, or queues a planner that amends it.
 */
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isPlanning, log, messageOf, runPlace, update } from "../pool/pool-state.ts";
import { NO_PLANS } from "../pool-settle/plan-attach-words.ts";
import { attachTaken, canTakePlans } from "../pool-settle/plan-writes.ts";
import type { PlanTakingContext } from "../pool-settle/plan-writes.types.ts";
import { parseOutcome } from "../pool-settle/pool-outcome.ts";
import { copyRefusedPlan } from "../pool-settle/pool-replan-once.ts";
import { close } from "../pool-settle/pool-settle.ts";
import { retry } from "../queue/person-actions/queue-retry.ts";
import { type Entry, find, replace } from "../queue/queue-entries-and-outcomes.ts";
import { movedRecordsOf } from "../queue/ticket-reads/queue-ticket-text.ts";
import { OUTCOME_FILE, PLAN_DIR, QUESTION_FILE } from "../worker-files/worker-files.ts";
import { checkHeldPlan } from "./held-plan-check.ts";
import type { Amending, AttachVerdict, HeldPlan, HeldRetry, Retried } from "./held-plans.types.ts";

/**
 * The held plan of the run `entry`, or null when it has none.
 * @param context the pool the run is on
 * @param entry the run
 */
export async function heldPlanOf(context: PoolContext, entry: Entry): Promise<HeldPlan | null> {
  const { outcome } = entry;
  if (!isFinishedPlanning(context, entry) || outcome?.kind !== "needs-human") return null;
  const run = runPlace(context, entry);
  const directory = join(run.dir, PLAN_DIR, ...(entry.batch === undefined ? [] : [entry.ticket.key]));
  return (await didWritePlanned(run.dir)) && (await hasPlan(directory)) ? { directory, heldOn: outcome.reason } : null;
}

/** Whether `entry` is a finished planning run of the pool `context`, and no talk session, which is a person's. */
const isFinishedPlanning = (context: PoolContext, entry: Entry): boolean => entry.phase === "finished" && entry.talk !== true && isPlanning(context, entry);

async function didWritePlanned(directory: string): Promise<boolean> {
  const read = await attemptAsync(() => readFile(join(directory, OUTCOME_FILE), "utf8"));
  return read.ok && parseOutcome(read.value).kind === "planned";
}

/** Whether `directory` is a plain folder with a markdown file in it and no planner's question, which is a person's and no plan. */
async function hasPlan(directory: string): Promise<boolean> {
  const info = await attemptAsync(() => lstat(directory));
  if (!info.ok || !info.value.isDirectory()) return false;
  const names = await readdir(directory);
  return !names.includes(QUESTION_FILE) && names.some((name) => name.endsWith(".md"));
}

/**
 * Retry the run whose plan is held: check the plan, then attach it or queue a planner that amends it. Nothing is closed or queued until the check has answered, and the run holds its place in `attaching` meanwhile, so no
 * pass and no second retry takes it. Undefined when the run was queued or started meanwhile. THROWS, naming why, when the run is already being checked or cannot be retried.
 * @param given the run, its held plan and the check that it is still the run retried
 */
export async function retryHeldPlan(given: HeldRetry): Promise<Retried | undefined> {
  const { context, entry } = given;
  const { name } = runPlace(context, entry);
  if (context.attaching.has(name)) throw new Error(`${entry.ticket.key}'s run has a plan of its own, or of its batch, being checked or attached, so it was not retried`);
  context.attaching.add(name);
  return checkThenRelease(given, name);
}

/** {@link checkThenTake} of what was `given`, releasing the run `name` from `attaching` however it ends. */
async function checkThenRelease(given: HeldRetry, name: string): Promise<Retried | undefined> {
  try {
    return await checkThenTake(given);
  } finally {
    given.context.attaching.delete(name);
  }
}

async function checkThenTake({ context, entry, held, isStillFinished }: HeldRetry): Promise<Retried | undefined> {
  const verdict = await checkHeldPlan(context, entry, held);
  if (!isStillFinished()) return leftAlone(context, entry.ticket.key);
  await (verdict.path === "attached" ? attach(context, entry, verdict) : amend(context, entry, { held, verdict }));
  log(`${entry.ticket.key}: its held plan is ${verdict.path === "attached" ? "attached" : "to be amended"} (${verdict.why})`);
  return { path: verdict.path, why: verdict.why };
}

/** Nothing done for a retry whose run was queued again while its plan was checked, which is what was asked. THROWS for a run of the pool `context` that is doing something else now: ticket `key` was not retried. */
function leftAlone(context: PoolContext, key: string): undefined {
  if (find(context.store.get(), key)?.phase !== "queued") throw new Error(`${key} changed while its held plan was checked, so it was not retried`);
}

/**
 * Attach the held plan of `entry` as `verdict` found it, stamped with the text read for the check, so that it does not read as stale and get planned again at its start.
 * @param context the pool the run is on
 * @param entry the run whose plan is attached
 * @param verdict the check's finding: the plan's files and the text read
 */
async function attach(context: PoolContext, entry: Entry, verdict: AttachVerdict): Promise<void> {
  const { key } = entry.ticket;
  if (!canTakePlans(context)) throw new Error(`${NO_PLANS}: attach the files by hand, so ${key} was not retried`);
  await close(context, key);
  await takePlan(context, entry, verdict);
  if (find(context.store.get(), key)?.phase !== "queued") throw new Error(`${key} changed while its held plan was being attached, so it was not retried`);
}

/** {@link attachTaken}, on the pool `context`, for the held plan of `entry`: its files `found`, stamped with the text `read`. THROWS, naming the run that was not retried, when the tracker refuses it. */
async function takePlan(context: PlanTakingContext, entry: Entry, { found, read }: AttachVerdict): Promise<void> {
  const { key } = entry.ticket;
  const isCurrent = () => isStillHeld(context, entry);
  try {
    await attachTaken(context, { ...entry, workspace: undefined, briefedAgainst: read }, { found, taking: { current: isCurrent, ends: () => new Map() } });
  } catch (error) {
    throw new Error(`the held plan could not be attached (${messageOf(error)}), so ${key} was not retried`, { cause: error });
  }
}

/** Whether the pool `context` still has the run `entry` as the finished run that was retried. */
function isStillHeld(context: PoolContext, entry: Entry): boolean {
  const now = find(context.store.get(), entry.ticket.key);
  return now?.phase === "finished" && now.finishedAt === entry.finishedAt;
}

/**
 * Queue the planner that amends the held plan of `entry`, with the plan copied where it reads it: its own plan folder is emptied as it starts.
 * @param context the pool the run is on
 * @param entry the run whose plan is amended
 * @param amending the held plan and why it did not go through
 * @param amending.held the plan on disk
 * @param amending.verdict the check's finding
 */
async function amend(context: PoolContext, entry: Entry, { held, verdict }: Amending): Promise<void> {
  const { key } = entry.ticket;
  const copies = copyRefusedPlan(context, key, held.directory);
  if (copies.length === 0) throw new Error(`the held plan in ${held.directory} could not be copied for a planner, so ${key} was not retried`);
  await close(context, key);
  const planHeld = { heldOn: held.heldOn, why: verdict.why, added: verdict.added };
  update(context, (queue) => replace(retry(queue, key, { now: context.now() }), key, ({ planRefused: _older, ...each }) => ({ ...each, ...movedRecordsOf(entry), previousPlan: copies, planHeld })));
}
