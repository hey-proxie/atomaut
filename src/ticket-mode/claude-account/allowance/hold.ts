// @ts-check
/** module: the hold on a queued run that waits for its allowance: taking it, keeping it and dropping it */
import type { SpentAllowance } from "../../../accounts/account-limit-message.types.ts";
import { levelLine } from "../../../lib/text/level-line.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { replace } from "../../queue/queue-entries-and-outcomes.ts";
import type { SpentHold } from "../allowance.types.ts";

/**
 * Log, as an error, a run whose hold is dropped after herdr refused to take the word that its allowance is back: nothing tells it again (HEY-426). A run that is working went on by itself, so it needed no telling.
 * @param context the pool's context
 * @param entry the run whose hold is dropped
 * @param seen the agent's status as herdr reads it
 */
export function reportUntoldReset(context: PoolContext, entry: Entry, seen: string): void {
  if (seen === "working" || entry.allowance?.untold !== true) return;
  log(levelLine(`${entry.batch ?? entry.ticket.key}: its agent was never told that its Claude allowance is back, and is not told now`, "error"));
}

/** Whether holding `entry` on `spent` would change it: a run already held on the same message and reset, with no dialog marked, is left as it is, so a pass writes nothing for it. PURE. */
export const isHoldChanging = (entry: Entry, spent: SpentAllowance): boolean =>
  entry.allowance?.until !== spent.until || entry.allowance.text !== spent.text || entry.waiting === true || entry.prompt !== undefined;

/**
 * Hold the run `key` as Waiting: allowance, until the reset `spent` names, from `now` or from when it was first held. A run held on the allowance is not
 * waiting on a person, so a dialog it was marked waiting on (the limit menu) is cleared. PURE.
 *
 * @param queue the board's queue, which holds the run
 * @param key the ticket key of the run to hold
 * @param options the message and the reset the run is held until, and the clock
 * @param options.spent the message and the reset the run is held until
 * @param options.now the clock, in milliseconds, which dates a new hold
 */
export const holdAllowance = (queue: Queue, key: string, options: SpentHold): Queue => {
  const { spent, now } = options;
  return replace(queue, key, ({ prompt: _menu, ...entry }) => ({ ...entry, waiting: false, allowance: { ...entry.allowance, until: spent.until, text: spent.text, since: entry.allowance?.since ?? now } }));
};

/**
 * The run `key` is no longer out of allowance: its hold is dropped. PURE.
 *
 * @param queue the board's queue, which holds the run
 * @param key the ticket key of the run whose hold is dropped
 */
export const releaseAllowance = (queue: Queue, key: string): Queue =>
  replace(queue, key, ({ allowance: _held, ...entry }) => entry);
