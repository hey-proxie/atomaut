// @ts-check
/** Says a line once, however often a sweep comes to it. */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";

/**
 * Logs `line` once per `key`: the pool looks at the same pull request on every sweep.
 * @param context the pool
 * @param key the key the line is logged under
 * @param line the line to log
 */
export function sayOnce(context: PoolContext, key: string, line: string): void {
  if (context.refusedHeads.has(key)) return;
  context.refusedHeads.add(key);
  log(line);
}
