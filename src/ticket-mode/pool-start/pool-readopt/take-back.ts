// @ts-check
/**
 * The tracker steps of a start, done for a run adopted without having done them.
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf } from "../../pool/pool-state.ts";
import { underWay } from "../../pool/work-under-way.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { takeTicket } from "../pool-start.ts";

/**
 * What a start does in the tracker once the agent is open, for a run adopted without having done it. A talk session starts none of it. Nothing waits on it: a failure goes to the log.
 * @param context the pool's context
 * @param entry the queue entry of the adopted run
 */
export function takeBack(context: PoolContext, entry: Entry): void {
  if (entry.talk === true) return;
  void underWay(context, `${entry.ticket.key}: the take of its ticket after a restart`, takeTicket(context, entry)).catch((error) => log(`${entry.ticket.key}: its ticket could not be taken for the run adopted after a restart (${messageOf(error)})`));
}
