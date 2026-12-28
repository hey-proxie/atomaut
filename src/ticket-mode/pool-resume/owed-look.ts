/**
 * The look at the reviewers a restart took, as a pass starts it, and made again when the instance before was replaced before its own ended (HEY-382).
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { underWayStillReported } from "../pool/work-under-way.ts";
import { restartReviewersAfter } from "../reviewer-after-restart/restart-reviewers.ts";
import type { OwedRun, Restart } from "./owed-runs.types.ts";
import { readRestartRecord, restartsPath, settleReviewerLook } from "./restart-reading.ts";

/**
 * Starts the look at the reviewers of the pool `context` after `restart`, not waited for, which settles the look `owed` when it ends. An instance's own start that finds one owed makes it as the boot or herdr
 * restart that owes it.
 * @param context The pool context.
 * @param restart The restart this pass read.
 * @param owed The look the record owes, when it owes one.
 */
export function lookAtReviewers(context: PoolContext, restart: Restart, owed: OwedRun | undefined): void {
  const resumed = restart === "instance" ? owed : undefined;
  const settle = owed === undefined ? undefined : () => settleUnlessStopping(context, owed);
  const herdrStartedAt = readRestartRecord(restartsPath(context))?.herdrStartedAt ?? null;
  void underWayStillReported(context, "the look at the reviewers a restart took", restartReviewersAfter(context, { restart: resumed?.restart ?? restart, herdrStartedAt, resumedAt: resumed?.at, settle }));
}

/** Takes the look `owed` off the record of the pool `context`. A stopping board keeps it: what the stop ended (a `gh` or `herdr` call under way) reads as a pull request that could not be looked at. */
function settleUnlessStopping(context: PoolContext, owed: OwedRun): void {
  if (!context.fillState.isStopping()) settleReviewerLook(context, owed);
}
