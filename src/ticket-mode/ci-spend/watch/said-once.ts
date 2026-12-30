// @ts-check
/** What the CI watch says in the log once, not at every sweep. */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";

/** What a sweep has said already, by pool, so a code host that cannot be asked is said once and not every three minutes. */
const said = new WeakMap<PoolContext, Set<string>>();

/**
 * Say `line` in the log, once for `topic`.
 * @param context the pool the line is said for
 * @param topic what the line is about, so it is said once per topic
 * @param line the line the log gets
 */
export function sayOnce(context: PoolContext, topic: string, line: string): void {
  const topics = said.get(context) ?? new Set<string>();
  said.set(context, topics);
  if (topics.has(topic)) return;
  topics.add(topic);
  log(line);
}
