/** The pool's pass: the live runs are watched and their pull requests held, then the free slots are filled, one pass at a time. */
// @ts-check

import { fill } from "../pool-start/pool-start.ts";
import { refreshStartReads } from "../pool-start/pool-start-reads.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { forceDrain } from "../pool-start/pool-drain.ts";
import { releaseTicketWaits } from "../pool/waiting/pool-ticket-wait.ts";
import { recordWaits } from "../queue/queue-long-waits.ts";
import { recordReservations } from "../queue/queue-reserve.ts";
import { noteWaitDay } from "../wait-days/file.ts";
import { noteSpans } from "../span-record/note.ts";
import { ageHolds } from "../ci-spend/hold.ts";
import { sweepMergeHolds } from "../merge-holds/sweep.ts";
import { reseatRuns } from "../pool-resume/pool-reseat.ts";
import { reconcileExposure } from "../pool/pool-exposure.ts";
import { refreshHostAlerts } from "../run-environment/host-alerts.ts";
import { refreshClaudeLogin } from "../claude-account/claude-login-hold.ts";
import { keepLiaisonSeat } from "../liaison/seat.ts";
import { sweepRunTmp } from "../run-environment/run-isolation.ts";
import { retryCrashed } from "../pool-resume/pool-crash-retry.ts";
import { recoverCrashed } from "../pool-resume/pool-crash-recovery.ts";
import { watch } from "./running-watch.ts";
import { isBoardStopping } from "../pool/board-stop.ts";

/** One pass: watch the live runs, then fill free slots. Passes never overlap; a call during a pass runs one more pass after it.
 * @param ctx the pool
 */
export async function tick(ctx: PoolContext): Promise<void> {
  const pass = ctx.tickState;
  if (pass.busy) {
    pass.again = true;
    return;
  }
  pass.busy = true;
  await passUntilQuiet(ctx);
}

async function passUntilQuiet(ctx: PoolContext): Promise<void> {
  const pass = ctx.tickState;
  try {
    do {
      pass.again = false;
      await passAndFill(ctx);
    } while (pass.again);
  } finally {
    pass.busy = false;
    ctx.looks.passEnded();
  }
}

async function passAndFill(ctx: PoolContext): Promise<void> {
  await passOnce(ctx);
  await fillPass(ctx);
}

/**
 * A stopping board only watches: the rest of a pass starts outside calls.
 * What is wrong with the host is put on the board's banner after the serves, so a serve that came back clears its alert in this pass; the slow reads of the host run beside the pass, not in it.
 * @param ctx the pool
 */
async function passOnce(ctx: PoolContext): Promise<void> {
  await watchAndHold(ctx);
  if (!isBoardStopping()) await keepHost(ctx);
}

/** The rest of a pass, which looks after the runs' seats and the host.
 * @param ctx the pool
 */
async function keepHost(ctx: PoolContext): Promise<void> {
  const reseating = reseatRuns(ctx);
  if (reseating !== null) await reseating;
  const checking = reconcileExposure(ctx);
  if (checking !== null) await checking;
  refreshHostAlerts(ctx);
  refreshClaudeLogin(ctx);
  keepLiaisonSeat(ctx);
  const sweeping = sweepRunTmp(ctx);
  if (sweeping !== undefined) await sweeping;
}

/** {@link watch} the runs of `ctx`, then hold the pull requests of a run with a round due from the merge queue, before the fill starts the round (HEY-305). */
async function watchAndHold(ctx: PoolContext): Promise<void> {
  await watch(ctx);
  if (!isBoardStopping()) await sweepMergeHolds(ctx);
}

/**
 * A drain's stopped runs are queued again before the fill, since a drain starts nothing in it. The start reads run beside the fill, which decides from what was last recorded.
 * @param ctx the pool
 */
async function fillPass(ctx: PoolContext): Promise<void> {
  const draining = forceDrain(ctx);
  if (draining !== null) await draining;
  const releasing = releaseTicketWaits(ctx);
  if (releasing !== null) await releasing;
  ageCiHolds(ctx);
  retryCrashed(ctx);
  recoverCrashed(ctx);
  if (!isBoardStopping()) refreshStartReads(ctx, () => tick(ctx));
  await fill(ctx);
  noteWaits(ctx);
}

/**
 * Record on each queued run which ticket it waits on and since when (`recordWaits`), and which has waited on files long enough to hold a reservation (`recordReservations`, A11-556, after `tickets.overlapReserveMinutes` of `ctx.settings`).
 * The queue of `ctx.store` is written only when a wait began, changed or ended. The waits are then folded into the day record (`noteWaitDay`, HEY-33), which outlasts them, and the tickets with no run that hold runs back into the span records (`noteSpans`, HEY-48), which `doctor` decides A11-347's check from.
 * @param ctx the pool
 */
function noteWaits(ctx: PoolContext): void {
  const queue = ctx.store.get();
  const at = ctx.now();
  const next = recordReservations(recordWaits(queue, at), at, ctx.settings.overlapReserveMinutes * 60_000);
  if (next !== queue) ctx.store.set(next);
  noteWaitDay(ctx, next, at);
  noteSpans(ctx, { queue: next, at });
}

/** One pass of the board has gone by for the runs held for their CI spend (A11-261). Written only when a hold changed.
 * @param ctx the pool
 */
function ageCiHolds(ctx: PoolContext): void {
  const before = ctx.store.get();
  const after = ageHolds(before);
  if (after !== before) ctx.store.set(after);
}
