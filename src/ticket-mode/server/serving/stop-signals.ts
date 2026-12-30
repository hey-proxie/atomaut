// @ts-check
/**
 * How the instance stops: the stop signals are held, and the runs still starting are waited for.
 */
import { constants } from "node:os";

import { markBoardStopping } from "../../pool/board-stop.ts";
import { log } from "../../pool/pool-state.ts";
import { startingRunCount } from "../../queue/queue-readopt.ts";
import type { Instance } from "../instance.types.ts";
import { CLOSES_WAIT_MS, STARTS_WAIT_MS, untilNoneStarting } from "../shutdown-wait.ts";

/**
 * Starts the jobserver with the stop signals already held: a signal that ends the process unhandled would drop the saves still waiting to be written (HEY-490).
 *
 * @param instance the instance to start
 */
export async function startStoppable(instance: Instance): Promise<void> {
  stopOnSignals(instance);
  await instance.jobserver.start();
}

/**
 * A second signal stops at once.
 *
 * @param instance the instance the signals stop
 */
function stopOnSignals(instance: Instance): void {
  const { live } = instance;
  process.on("exit", () => live.stopHints());
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      if (live.isStopping) return void endNow(instance, signal);
      live.isStopping = true;
      markBoardStopping();
      void startsSettled(instance).finally(() => endNow(instance, signal));
    });
  }
}

/**
 * The request thread kills the checks it started before the instance ends, as its own exit handlers do not run when this thread exits.
 *
 * @param instance the instance to end
 * @param instance.live what holds the request thread
 * @param instance.jobserver the jobserver to close
 * @param signal the signal the exit code is made from
 */
async function endNow({ live, jobserver }: Instance, signal: "SIGINT" | "SIGTERM" | "SIGHUP"): Promise<void> {
  try {
    await Promise.all([live.thread?.stop(), jobserver.close()]);
  } finally {
    process.exit(128 + constants.signals[signal]);
  }
}

/**
 * The runs still starting are waited for first, since an instance that ends while a run's agent is not open leaves herdr nothing to list.
 *
 * @param instance the instance that stops
 * @param instance.board the board whose starts are ended and whose closes settle
 * @param instance.live what stops the change hints
 */
async function startsSettled({ board, live }: Instance): Promise<unknown> {
  live.stopHints();
  board.pool.endStarts?.();
  const left = await untilNoneStarting({ starting: () => startingRunCount(board.store.get()) });
  if (left > 0) log(`${left} run${left === 1 ? " was" : "s were"} still starting after ${STARTS_WAIT_MS / 1000} s, so the instance stops anyway`);
  return board.pool.settleCloses?.(CLOSES_WAIT_MS);
}
