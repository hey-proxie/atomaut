// @ts-check
/**
 * A batch's order recorded in the tracker as blocker relations, and what is said when there is no order to record.
 */

import { attemptAsync } from "../../../lib/attempt.ts";
import type { Order } from "../../plan-claims/batch-order.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import { ORDER_FILE } from "../../worker-files/worker-files.ts";
import type { BlockingAdder } from "./order-blockers.types.ts";

export function noOrderRecorded(keys: readonly string[]): Order {
  log(`the planning run of ${keys.join(", ")} wrote no ${ORDER_FILE} as a plain file, so their order was not recorded`);
  return new Map();
}

export function orderNotUsed(path: string, refusal: string): Order {
  log(`${path} was not used, so no order was recorded: ${refusal}`);
  return new Map();
}

export async function recordOrderBlockers(context: PoolContext, keys: readonly string[], order: Order): Promise<void> {
  const add = context.source.addBlockers?.bind(context.source);
  for (const [key, { after }] of order) {
    if (add === undefined || after.length === 0 || !keys.includes(key)) continue;
    await recordBlocking(add, key, after);
  }
}

/** Record the tickets `after` as blocking `key` with `add`, the tracker's own call: a refusal is logged, and the plans stand without the relation. */
async function recordBlocking(add: BlockingAdder, key: string, after: readonly string[]): Promise<void> {

  const recorded = await attemptAsync(() => add(key, after));
  if (!recorded.ok) log(`${after.join(", ")} could not be recorded as blocking ${key}: ${messageOf(recorded.error)}`);
}
