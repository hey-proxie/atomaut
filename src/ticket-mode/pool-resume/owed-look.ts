/**
 * The look at the reviewers a restart took, as a pass starts it, and made again when the instance before was replaced before its own ended (HEY-382).
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { restartReviewersAfter } from "../reviewer-after-restart/restart-reviewers.ts";
import { type OwedRun, type Restart } from "./owed-runs.ts";
import { readRestartRecord, restartsPath, settleReviewerLook } from "./restart-reading.ts";

/**
 * Starts the look at the reviewers of the pool `ctx` after `restart`, not waited for, which settles the look `owed` when it ends. An instance's own start that finds one owed makes it as the boot or herdr
 * restart that owes it.
 * @param ctx The pool context.
 * @param restart The restart this pass read.
 * @param owed The look the record owes, when it owes one.
 */
export function lookAtReviewers(ctx: PoolContext, restart: Restart, owed: OwedRun | undefined): void {
  const resumed = restart === "instance" ? owed : undefined;
  const settle = owed === undefined ? undefined : () => settleUnlessStopping(ctx, owed);
  const herdrStartedAt = readRestartRecord(restartsPath(ctx))?.herdrStartedAt ?? null;
  void restartReviewersAfter(ctx, { restart: resumed?.restart ?? restart, herdrStartedAt, resumedAt: resumed?.at, settle });
}

/** Takes the look `owed` off the record of the pool `ctx`. A stopping board keeps it: what the stop ended (a `gh` or `herdr` call under way) reads as a pull request that could not be looked at. */
function settleUnlessStopping(ctx: PoolContext, owed: OwedRun): void {
  if (!ctx.fillState.isStopping()) settleReviewerLook(ctx, owed);
}
