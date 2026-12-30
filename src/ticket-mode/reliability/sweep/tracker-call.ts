// @ts-check
/** module: a tracker call of the reliability sweep, bounded in time, and what the sweep says once */
import { withinTime } from "../../../install/time-limit.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";

/** What the sweep has said already, so a refusal that holds for ever is said once: by ticket and step. */
const said = new Set<string>();
export const sayOnce = (key: string, line: string): void => {
  if (said.has(`${key} ${line}`)) return;
  said.add(`${key} ${line}`);
  log(line);
};

/**
 * `ask`, given the time the board's other tracker reads are (`context.readMs`): a call that never answers is a failure of the step, not a sweep that never ends.
 * @param context the pool whose read time bounds the call
 * @param what what the call is for, in the failure's message
 * @param ask the tracker call to bound
 */
export const within = <T>(context: PoolContext, what: string, ask: Promise<T>): Promise<T> => withinTime(context.readMs, `the tracker's ${what}`, ask);
