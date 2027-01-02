/** The pool's pass: the live runs are watched and their pull requests held, then the free slots are filled, one pass at a time. */
// @ts-check

import { ageHolds } from "../ci-spend/hold.ts";
import { refreshClaudeLogin } from "../claude-account/claude-login-hold.ts";
import { writeDoctorRows } from "../doctor-rows/write.ts";
import { takeBackFiles } from "../file-release/take-back.ts";
import { syncTrialWaits } from "../fleet-trial-waits/sync.ts";
import { keepLiaisonSeat } from "../liaison/seat.ts";
import { sweepMergeHolds } from "../merge-holds/sweep.ts";
import { isBoardStopping } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { reconcileExposure } from "../pool/pool-exposure.ts";
import { dropExpiredProposals } from "../pool/pool-proposal.ts";
import { releaseTicketWaits } from "../pool/waiting/pool-ticket-wait.ts";
import { underWay } from "../pool/work-under-way.ts";
import { recoverCrashed } from "../pool-resume/pool-crash-recovery.ts";
import { retryCrashed } from "../pool-resume/pool-crash-retry.ts";
import { reseatRuns } from "../pool-resume/pool-reseat.ts";
import { forceDrain } from "../pool-start/pool-drain.ts";
import { fill } from "../pool-start/pool-start.ts";
import { refreshStartReads } from "../pool-start/pool-start-reads.ts";
import { recordWaits } from "../queue/waits/queue-long-waits.ts";
import { recordReservations } from "../queue/waits/queue-reserve.ts";
import { noteRetro } from "../retro-figures/record.ts";
import { refreshHostAlerts } from "../run-environment/host-alerts.ts";
import { sweepRunTemporary } from "../run-environment/run-isolation.ts";
import { writeScopeFigures } from "../scope-figures/write.ts";
import { noteSpans } from "../span-record/note.ts";
import { noteWaitDay } from "../wait-days/file.ts";
import { watch } from "./running-watch.ts";

/** One pass: watch the live runs, then fill free slots. Passes never overlap; a call during a pass runs one more pass after it.
 * @param context the pool
 */
export async function runPass(context: PoolContext): Promise<void> {
  const pass = context.tickState;
  if (pass.busy) {
    pass.again = true;
    return;
  }
  pass.busy = true;
  await underWay(context, "a pass", passUntilQuiet(context));
}

async function passUntilQuiet(context: PoolContext): Promise<void> {
  const pass = context.tickState;
  try {
    do {
      pass.again = false;
      await passAndFill(context);
    } while (pass.again);
  } finally {
    pass.busy = false;
    context.looks.passEnded();
  }
}

async function passAndFill(context: PoolContext): Promise<void> {
  await passOnce(context);
  await fillPass(context);
}

/**
 * A stopping board only watches: the rest of a pass starts outside calls.
 * What is wrong with the host is put on the board's banner after the serves, so a serve that came back clears its alert in this pass; the slow reads of the host run beside the pass, not in it.
 * @param context the pool
 */
async function passOnce(context: PoolContext): Promise<void> {
  await watchAndHold(context);
  if (!isBoardStopping()) await keepHost(context);
}

/** The rest of a pass, which looks after the runs' seats and the host.
 * @param context the pool
 */
async function keepHost(context: PoolContext): Promise<void> {
  const reseating = reseatRuns(context);
  if (reseating !== null) await reseating;
  const checking = reconcileExposure(context);
  if (checking !== null) await checking;
  if (isBoardStopping()) return;
  startBesides(context);
  const sweeping = sweepRunTemporary(context);
  if (sweeping !== undefined) await sweeping;
}

/** Starts what runs beside the pass and is not waited for.
 * @param context the pool
 */
function startBesides(context: PoolContext): void {
  syncTrialWaits(context);
  refreshHostAlerts(context);
  refreshClaudeLogin(context);
  keepLiaisonSeat(context);
  writeDoctorRows(context);
  writeScopeFigures(context);
  dropExpiredProposals(context);
}

/** {@link watch} the runs of `context`, then hold the pull requests of a run with a round due from the merge queue, before the fill starts the round (HEY-305). */
async function watchAndHold(context: PoolContext): Promise<void> {
  await watch(context);
  if (!isBoardStopping()) await sweepMergeHolds(context);
}

/**
 * A drain's stopped runs are queued again before the fill, since a drain starts nothing in it. The start reads run beside the fill, which decides from what was last recorded.
 * @param context the pool
 */
async function fillPass(context: PoolContext): Promise<void> {
  const draining = forceDrain(context);
  if (draining !== null) await draining;
  const releasing = releaseTicketWaits(context);
  if (releasing !== null) await releasing;
  settleHolds(context);
  retryCrashed(context);
  recoverCrashed(context);
  if (!isBoardStopping()) refreshStartReads(context, () => runPass(context));
  await fill(context);
  noteWaits(context);
}

/**
 * Record on each queued run which ticket it waits on and since when (`recordWaits`), and which has waited on files long enough to hold a reservation (`recordReservations`, A11-556, after `tickets.overlapReserveMinutes` of `context.settings`).
 * The queue of `context.store` is written only when a wait began, changed or ended. The waits are then folded into the day record (`noteWaitDay`, HEY-33), which outlasts them, and the tickets with no run that hold runs back into the span records (`noteSpans`, HEY-48), which `doctor` decides A11-347's check from. What `retro` reads of the runs is copied last (`noteRetro`, HEY-440).
 * @param context the pool
 */
function noteWaits(context: PoolContext): void {
  const queue = context.store.get();
  const at = context.now();
  const next = recordReservations(recordWaits(queue, at), at, context.settings.overlapReserveMinutes * 60_000);
  if (next !== queue) context.store.set(next);
  noteWaitDay(context, next, at);
  noteSpans(context, { queue: next, at });
  noteRetro(context, next, at);
}

/** Settle what the runs of `context` hold before a queued one is offered anything: the files a woken run takes back (HEY-595), and the age of the CI holds. */
function settleHolds(context: PoolContext): void {
  takeBackFiles(context);
  ageCiHolds(context);
}

/** One pass of the board has gone by for the runs held for their CI spend (A11-261). Written only when a hold changed.
 * @param context the pool
 */
function ageCiHolds(context: PoolContext): void {
  const before = context.store.get();
  const after = ageHolds(before);
  if (after !== before) context.store.set(after);
}
