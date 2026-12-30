// @ts-check
/**
 * The round a queued run starts as: planned again when its plan is stale, its stacked base merged in, or a person asked when that merge is held.
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { isPlanning, update } from "../../pool/pool-state.ts";
import { ticketNow } from "../../pool-prepare/pool-prepare/ticket-now.ts";
import { replanStale } from "../../pool-ticket-text/pool-ticket-text.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { finish } from "../../queue/queue-transitions.ts";
import { heldMergeOnce, mergeBeforeRound, NO_MERGE, withConflict } from "../stacked-round-merge.ts";
import type { RoundToStart } from "./round-to-start.types.ts";

/**
 * Pick the round a queued run starts as, after its stacked base is merged in: a work run no longer waits for a person to settle an open decision, its planner settled it and a worker decides the rest. A review round may wait on its stacked base instead.
 * Only a work run reads the tracker here, so a planning run or a review round starts as it did before. A work run whose plan was stamped with a description the ticket no longer has, or that a blocker's findings reached after the plan was written, plans again before it starts.
 * @param context the pool
 * @param entry the queued run
 */
export async function roundToStart(context: PoolContext, entry: Entry): Promise<RoundToStart | null> {
  const queuedRun = await replannedRun(context, entry);
  const merge = queuedRun.review === undefined || queuedRun.stackBase === undefined ? NO_MERGE : await mergeBeforeRound(context, queuedRun);
  const held = merge.held;
  const feedback = held === null ? merge.feedback : heldMergeOnce(context, queuedRun, held);
  if (held !== null && feedback === null) return needsHuman(context, entry, held);
  const round = feedback === null ? queuedRun : withConflict(queuedRun, feedback);
  return { round, queuedRun };
}

async function replannedRun(context: PoolContext, entry: Entry): Promise<Entry> {
  const isWork = !isPlanning(context, entry) && entry.review === undefined;
  const fresh = isWork ? await ticketNow(context, entry.ticket) : undefined;
  return fresh === undefined ? entry : await replanStale(context, entry, fresh);
}

function needsHuman(context: PoolContext, entry: Entry, reason: string): null {
  update(context, (queue) => finish(queue, entry.ticket.key, { outcome: { kind: "needs-human", reason }, now: context.now() }));
  return null;
}
