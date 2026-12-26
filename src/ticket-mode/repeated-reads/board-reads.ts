/**
 * The {@link RepeatedReads} of each board, on the board's clock, ledger of calls and log (HEY-448). Apart from the rule itself, which the request thread loads and must not reach the pool's modules.
 * @module
 */
import { callOutcomes } from "../outside-calls/call-outcomes.ts";
import { log } from "../pool/pool-state.ts";
import { RepeatedReads } from "./repeated-reads.ts";
import type { BoardReads, Miss } from "./repeated-reads.types.ts";

/** The reads of each board, by its ledger of calls, so the sweeps of one board share one outage. */
const boards = new WeakMap<object, RepeatedReads>();

/** The read `miss` names failed, on the board of `context`. */
export const readMissed = (context: BoardReads, miss: Miss): void => readsOf(context).missed(miss);

/** The read counted under `key` answered, on the board of `context`. */
export const readAnswered = (context: BoardReads, key: string): void => readsOf(context).answered(key);

/** The reads of the board of `context`, on its clock (`now`), its ledger of calls (`calls`) and its log. */
export function readsOf(context: BoardReads): RepeatedReads {
  const by = context.calls ?? context;
  const held = boards.get(by) ?? new RepeatedReads({ now: () => context.now(), calls: context.calls ?? callOutcomes, log });
  boards.set(by, held);
  return held;
}
