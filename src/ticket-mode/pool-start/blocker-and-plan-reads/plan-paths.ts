// @ts-check
/**
 * The paths each queued run's plan declares, downloaded and recorded on the run with the plan's stamp, or why the plan could not be read.
 */

import { withinTime } from "../../../install/time-limit.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { parsePaths } from "../../plan-claims/overlap.ts";
import { stepPathsOf } from "../../plan-claims/plan-step-sections.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf, update } from "../../pool/pool-state.ts";
import { planFiles, plannedAgainstOf, readCurrentPlan } from "../../pool-ticket-text/pool-ticket-text.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordPaths, recordPathsFailure } from "../../queue/queue-transitions.ts";
import { recordPlannedAgainst } from "../../queue/ticket-reads/queue-ticket-text.ts";
import { READ_RETRY_MS, retryTime } from "../../queue/waits/start-reads.ts";
import type { PlanPaths } from "./plan-paths.types.ts";

/**
 * Read the paths each of `entries`' plans declares, and record them on the runs, all at once and each as its own read ends, so a plan that is slow to download holds no other. A plan the tracker refuses to give, or does not give
 * within `context.readMs` (A11-359, A11-364), or one the board cannot parse, is recorded as that run's failure, with when it is asked again, and said in the log; each other plan is read as it would be: one ticket's plan does not hold the
 * others, since a run whose plan is unread is never started, so a failing one is not started beside a run it may overlap (A11-125). A download that outlives its timeout is not cancelled, and its late files are read by the next try.
 * A machine that names no plan downloads nothing, so its paths are recorded in the pass that asks.
 * @param context the pool, with its settings, its clock and its read limit
 * @param entries the queued runs whose plans are read
 */
export async function readPaths(context: PoolContext, entries: readonly Entry[]): Promise<void> {
  const reading = entries.map(({ ticket }) => readPathsOf(context, ticket));
  if (context.settings.plan !== null) await Promise.all(reading);
}

/**
 * Read one ticket's plan and record its paths and stamp, or why it could not be read. Never throws. The plan's stamp is read from the same download: it says which text of the ticket the plan was written against.
 * @param context the pool, with its settings, its clock and its read limit
 * @param ticket the ticket whose plan is read
 */
async function readPathsOf(context: PoolContext, ticket: Ticket): Promise<void> {
  const retryAt = context.now() + READ_RETRY_MS;
  const why = await readPlanPaths(context, ticket);
  if (why === null) return;
  update(context, (queue) => recordPathsFailure(queue, new Map([[ticket.key, why]]), retryAt));
  log(`${ticket.key}: its plan could not be read (${why}); the board asks again at ${retryTime(retryAt)}`);
}

async function readPlanPaths(context: PoolContext, ticket: Ticket): Promise<string | null> {
  try {
    await downloadAndRecordPlan(context, ticket);
    return null;
  } catch (error) {
    return messageOf(error).split("\n", 1)[0];
  }
}

async function downloadAndRecordPlan(context: PoolContext, ticket: Ticket): Promise<void> {
  const { plan } = context.settings;
  const text = plan === null ? null : await withinTime(context.readMs, `the download of ${ticket.key}'s plan`, downloadedPlanText(context, ticket, plan));
  const declared = pathsIn(text);
  const stamp = text === null ? null : plannedAgainstOf(text);
  update(context, (queue) => recordPlannedAgainst(recordPaths(queue, new Map([[ticket.key, declared.paths]]), new Map([[ticket.key, declared.stepPaths]])), new Map([[ticket.key, stamp]])));
}

/** The text of the current plan of `ticket`, its files downloaded into the folder of `context` first and matched by the pattern `plan`, or null when it has none. */
async function downloadedPlanText(context: PoolContext, ticket: Ticket, plan: string): Promise<string | null> {
  const current = await readCurrentPlan(await planFiles(context, ticket), plan);
  return current?.text ?? null;
}

/**
 * What a ticket's current plan declares of the files its work touches: the repository-prefixed paths of its `## Paths` section, each once, and the paths each step section lists, by step number
 * (A11-175, see `plan-step-sections.ts`). A ticket with no current plan declares none.
 * @param text the current plan's text, or null when there is none
 */
function pathsIn(text: string | null): PlanPaths {
  return text === null ? { paths: [], stepPaths: {} } : { paths: [...new Set(parsePaths(text))], stepPaths: stepPathsOf(text) };
}
