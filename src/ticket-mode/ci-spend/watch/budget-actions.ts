// @ts-check
/** Acts on a run's CI budget: its worker is warned, or the run is held. */
import { atRefusalLevel } from "../../../herdr-agents/prompt-refusals.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { forgetRun, log, runPlace, update } from "../../pool/pool-state.ts";
import { offerToAgentAsync } from "../../pool-resume/pool-resume.ts";
import { isClosedOrGone } from "../../pool-start/pool-drain.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { find, isLive } from "../../queue/queue-entries-and-outcomes.ts";
import { budgetStep, holdDue, holdReason, warnPrompt } from "../budget.ts";
import { requeueForCiHold, tellFinishedRun } from "../hold.ts";
import type { CiSettings } from "../index.types.ts";
import { recordAdvisory, recordBudgetStep, runsOf } from "../store.ts";
import { ticketFiguresOf } from "../total.ts";
import type { HoldFacts, Spending } from "./budget-actions.types.ts";
import { isBudgeted } from "./read-schedule.ts";
import { isPublicOnly } from "./repository-facts.ts";

/**
 * The weighted minutes the ticket's pushes have cost, from the runs the board holds.
 * @param context the pool whose queue holds the runs
 * @param key the ticket's key
 */
const weightedOf = (context: PoolContext, key: string): number => ticketFiguresOf(context.store.get().ciSpend?.[key]).weighted;

/**
 * Whether the board may act on this run's worker: it is running, on its own, with nobody talking to it. A run still starting is acted on once it runs.
 * @param entry the run on the board
 */
const isActable = (entry: Entry): boolean => entry.phase === "running" && entry.batch === undefined && entry.talk !== true;

/**
 * Act on the budget for the run of ticket `key`, from the runs `context`'s queue holds now, with this sweep's `settings`.
 * @param context the pool whose queue, settings and herdr the run is on
 */
export async function actOnBudget(context: PoolContext, key: string, settings: CiSettings): Promise<void> {
  const spending = await spendingOf(context, key, settings);
  if (spending === null) return;
  const step = budgetStep(spending.weighted, spending.budget, context.store.get().ciSpend?.[key]);
  if (step.kind === "warn") await warn(context, spending);
  else if (step.kind === "hold") await holdOrWarn(context, spending, step.multiple);
}

/**
 * The run of ticket `key` on `context` and its spend against the budget of `settings`, or null when there is nothing to act on. The visibility is asked without holding the loop, so the run is taken as it is after the answer: one that a person began to
 * talk to, or that stopped running, is not acted on as it was before.
 * @param context the pool whose queue holds the run
 */
async function spendingOf(context: PoolContext, key: string, settings: CiSettings): Promise<Spending | null> {
  const { budget } = settings;
  const asked = find(context.store.get(), key);
  const weighted = weightedOf(context, key);
  const isOverBudget = budget > 0 && weighted > budget;
  if (!isOverBudget || asked === undefined || !isBudgeted(asked)) return null;
  const advisory = await markedAdvisory(context, asked, settings);
  const entry = find(context.store.get(), key);
  return entry === undefined || !isBudgeted(entry) ? null : { entry, weighted, budget, advisory };
}

/**
 * Whether the run of `entry` is advisory, recorded on `context`'s queue when that changes (an idle sweep writes nothing): it works only in public repositories, and `settings` do not hold those.
 * @param context the pool whose queue records the flag
 * @param entry the run on the board
 * @param settings the CI settings of this sweep
 * @param settings.holdPublic whether public repositories are held too
 */
async function markedAdvisory(context: PoolContext, entry: Entry, { holdPublic }: CiSettings): Promise<boolean> {
  const key = entry.ticket.key;
  const advisory = !holdPublic && await isPublicOnly(context, entry);
  const wasAdvisory = context.store.get().ciSpend?.[key]?.advisory === true;
  if (wasAdvisory !== advisory) update(context, (queue) => recordAdvisory(queue, key, { advisory }));
  return advisory;
}

/**
 * Take the hold at `multiple` when it is due, unless `spending` says the run is advisory. Otherwise record on `context`'s queue a multiple that only old jobs reached as held, and warn a worker that was never warned.
 * @param context the pool the run is on
 */
async function holdOrWarn(context: PoolContext, spending: Spending, multiple: number): Promise<void> {
  const { entry, weighted, budget, advisory } = spending;
  const key = entry.ticket.key;
  const record = context.store.get().ciSpend?.[key];
  const gate = holdDue(record, runsOf(context.store.get(), key), { budget, now: context.now() });
  if (gate === "due" && !advisory) return hold(context, spending, multiple);
  if (gate === "backfill") {
    update(context, (queue) => recordBudgetStep(queue, key, { held: multiple, heldBudget: budget }));
    log(`${key}: its ticket's CI is ~${weighted} weighted minutes (${multiple}× the budget of ${budget}), which jobs started since its history was read or its last hold did not take it to, so it is not held`);
  }
  if (record?.warned === undefined) await warn(context, spending);
}

/**
 * Warn the worker of the run `spending` describes, past its budget, once, and record it on `context`'s queue. A finished run has no pane: its card shows the line in amber, and that is all.
 * @param context the pool whose queue records the warning
 */
async function warn(context: PoolContext, spending: Spending): Promise<void> {
  const { entry, weighted, budget } = spending;
  if (!await workerTold(context, spending)) return;
  const key = entry.ticket.key;
  update(context, (queue) => recordBudgetStep(queue, key, { warned: weighted }));
  log(`${key}: its ticket's CI is ~${weighted} weighted minutes, past the budget of ${budget}${isLive(entry) ? "; its worker was told" : ""}`);
}

/**
 * Whether the worker of the run `spending` describes needs no telling or has now been told, through `context`: a finished run has no pane, and a live one is told only while it is running. A run still starting is told by a later sweep.
 * @param context the pool whose herdr holds the worker's pane
 */
async function workerTold(context: PoolContext, spending: Spending): Promise<boolean> {
  if (!isLive(spending.entry)) return true;
  return isActable(spending.entry) && await tellWorker(context, spending);
}

/**
 * Tell the running worker `spending` describes, in its pane on `context`'s herdr, that its ticket is past the budget. True when herdr took the prompt; a refusal is said and the next sweep tells it again.
 * @param context the pool whose herdr holds the pane
 * @param spending the run's spend against the budget
 * @param spending.entry the run on the board
 * @param spending.weighted the weighted minutes its ticket has cost
 * @param spending.budget the budget the ticket is held to
 * @param spending.advisory whether the run is advisory
 */
async function tellWorker(context: PoolContext, { entry, weighted, budget, advisory }: Spending): Promise<boolean> {
  const refusal = await offerToAgentAsync(context, runPlace(context, entry), warnPrompt(weighted, budget, { advisory }));
  if (refusal !== null) log(atRefusalLevel(`${entry.ticket.key} could not be told its ticket is past its CI budget: ${refusal}`, refusal));
  return refusal === null;
}

/**
 * Hold the run `spending` describes at `multiple` times the budget, on `context`. A running run is stopped and queued again, as the update drain stops one, with the session its agent had; nothing is queued beside an agent that would not close, and the next sweep tries again. A
 * finished run is not stopped. A run still starting, or one a person is talking to, is left for a later sweep. The close is asked without holding the loop, so a run that ended or was stopped meanwhile is not queued again.
 * @param context the pool the run is on
 * @param spending the run's spend against the budget
 * @param spending.entry the run on the board
 * @param spending.weighted the weighted minutes its ticket has cost
 * @param spending.budget the budget the ticket is held to
 * @param multiple the multiple of the budget the hold is taken at
 */
async function hold(context: PoolContext, { entry, weighted, budget }: Spending, multiple: number): Promise<void> {
  const { now } = context;
  const key = entry.ticket.key;
  const facts: HoldFacts = { key, reason: holdReason(weighted, budget, multiple), recorded: { warned: weighted, held: multiple, heldBudget: budget, heldAt: now() } };
  if (entry.phase === "finished") return holdFinishedRun(context, facts);
  if (!isActable(entry) || !await isClosedOrGone(context, entry, "for its CI spend") || !isActable(find(context.store.get(), key) ?? entry)) return;
  requeueRun(context, entry, facts);
}

function holdFinishedRun(context: PoolContext, { key, reason, recorded }: HoldFacts): void {
  update(context, (queue) => recordBudgetStep(tellFinishedRun(queue, key, reason), key, recorded));
  log(`${key}: ${reason}; its next round carries the reason`);
}

function requeueRun(context: PoolContext, entry: Entry, { key, reason, recorded }: HoldFacts): void {
  const { claudeSessions, now } = context;
  const session = entry.workspace === undefined ? undefined : claudeSessions.get(entry.workspace);
  forgetRun(context, runPlace(context, entry).name);
  update(context, (queue) => recordBudgetStep(requeueForCiHold(queue, key, { reason, now: now(), session }), key, recorded));
  log(`${key}: ${reason}; its run was stopped and queued again, and resumes its session on the board's next round`);
}
