/** The CI spend watch: one sweep reads the CI of the runs that are due, then acts on the budget of each budgeted run. */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import { underWay } from "../pool/work-under-way.ts";
import { liveCiSettings } from "./live-settings.ts";
import { readTicket } from "./watch/branch-reads.ts";
import type { ReadBranchCi } from "./watch/branch-reads.types.ts";
import { actOnBudget } from "./watch/budget-actions.ts";
import { firstReadsLimited, isBudgeted, isDueToRead, isReadForClosing } from "./watch/read-schedule.ts";
import { sayOnce } from "./watch/said-once.ts";

/** The sweeps under way, so a slow one is not started a second time beside itself. */
const sweeping = new WeakSet<PoolContext>();

/**
 * One sweep: read the CI of every run that is starting, running, or finished with a pull request open, and act on the budget. Never throws, and never overlaps itself. The caller does not wait on it. A code host without
 * `readBranchCi` changes nothing.
 * @param context the pool whose queue, settings and code host the sweep uses
 */
export async function watchCiSpend(context: PoolContext): Promise<void> {
  if (sweeping.has(context)) return;
  const { codeHost } = context;
  const { readBranchCi } = codeHost;
  if (readBranchCi === undefined) return sayOnce(context, "no-host", "the code host reads no branch's CI (contract 1.22), so what pushes cost is not counted and no budget is kept");
  sweeping.add(context);
  await underWay(context, "the CI spend watch", sweepOnce(context, readBranchCi.bind(codeHost)));
}

async function sweepOnce(context: PoolContext, readBranchCi: ReadBranchCi): Promise<void> {
  try {
    const counted = await attemptAsync(() => countCi(context, readBranchCi));
    if (!counted.ok) log(`the CI of the runs could not be counted: ${messageOf(counted.error)}`);
  } finally {
    sweeping.delete(context);
  }
}

async function countCi(context: PoolContext, readBranchCi: ReadBranchCi): Promise<void> {
  const { store } = context;
  const settings = liveCiSettings(context, (problem) => sayOnce(context, `settings ${problem}`, problem));
  if (store.get().ciBudget !== settings.budget) update(context, (queue) => ({ ...queue, ciBudget: settings.budget }));
  const runs = store.get().entries.filter((entry) => isBudgeted(entry) || isReadForClosing(context, entry));
  const due = runs.filter((each) => isDueToRead(context, each));
  for (const entry of firstReadsLimited(context, due)) await readTicket(context, entry, readBranchCi);
  const budgetedRuns = runs.filter(isBudgeted);
  for (const entry of budgetedRuns) await actOnBudget(context, entry.ticket.key, settings);
}
