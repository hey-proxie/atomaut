// @ts-check
/**
 * The open stand-off of a finished run routed, once for each head: to the deciding agent when a decision is at issue, else to the worker.
 */

import { decisionsWithoutAutomatic } from "../../../auto-answers/entry.ts";
import { planDecisions } from "../../../pool-ticket-text/pool-ticket-text.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import { standoffRound } from "../../../queue/review/queue-standoff.ts";
import { disputedDecision } from "../../../round-limits/standoff-dispute.ts";
import { standoffPlannerFeedback, standoffWorkerFeedback } from "../../../round-limits/standoff-words.ts";
import type { PoolContext } from "../../pool-context.types.ts";
import { log, update } from "../../pool-state.ts";

/**
 * Whether the stand-off of `entry` is still at the head its pull request has, and the deciding agent has not overridden it.
 * @param entry the run whose stand-off is read
 * @param standoff the stand-off of the run
 */
const isStandoffAtHead = (entry: Entry, standoff: NonNullable<Entry["standoff"]>): boolean =>
  entry.pullHeads?.[standoff.url]?.head === standoff.head && standoff.planner?.decision !== "overridden";

/**
 * Routes the open stand-off of a finished run, once for each head (A11-290): a round of the deciding agent when the worker's reply disputes a decision of the plan or the ticket, or the board opened the stand-off itself for a block the worker contested
 * (A11-553), on every machine whether or not `tickets.planner` is set, else a round of the worker, which carries the re-reviewer's reasons. A stand-off the deciding agent has decided goes to the worker, with what it decided, unless it overrode the review: that
 * block was a defect and the re-review is the round that follows. Returns whether a round was queued; the stand-off of a head the pull request has left is not routed (the heads' record settles it).
 * The plan is read without holding the thread (HEY-631), so the queue can move meanwhile: a run that is no longer finished, or whose stand-off is another by then, is not routed, and the next pass looks again.
 * The deciding agent is asked only when the worker's reply disputes a decision, since only it can change one, so a dispute goes to it and nothing else does.
 * @param context the pool
 * @param entry the run whose stand-off is routed
 */
export async function didStartStandoffRound(context: PoolContext, entry: Entry): Promise<boolean> {
  const { standoff } = entry;
  if (standoff === undefined || !isRoutableStage(standoff.stage) || !isStandoffAtHead(entry, standoff)) return false;
  const disputed = standoff.stage === "open" ? await decisionAtIssue(context, entry, standoff) : null;
  if (!isStillHeld(context, entry.ticket.key, standoff)) return false;
  const stage = disputed === null ? "worker" : "planner";
  log(`${entry.ticket.key}: ${standoff.url} stayed not convinced at ${standoff.head.slice(0, 8)}; the stand-off goes to ${stage === "planner" ? `the deciding agent (${disputed})` : "the worker"}`);
  update(context, (queue) => standoffRound(queue, entry.ticket.key, { stage, feedback: stage === "planner" ? standoffPlannerFeedback(standoff) : standoffWorkerFeedback(standoff), now: context.now() }));
  return true;
}

/**
 * Whether the run of ticket `key` is still finished and still holds `standoff` as it was read: the same pull request, head and stage.
 * @param context the pool
 * @param key the run's ticket
 * @param standoff the stand-off as read before the plan
 */
function isStillHeld(context: PoolContext, key: string, standoff: NonNullable<Entry["standoff"]>): boolean {
  const now = context.store.get().entries.find((each) => each.ticket.key === key);
  const held = now?.standoff;
  return now?.phase === "finished" && held?.url === standoff.url && held.head === standoff.head && held.stage === standoff.stage && isStandoffAtHead(now, held);
}

/**
 * Whether a stand-off at this stage can be routed to a round: it is still open, or the planner has decided it and
 * the round has not run yet. PURE.
 * @param stage the stand-off's stage
 * @returns whether the stand-off can be routed
 */
function isRoutableStage(stage: NonNullable<Entry["standoff"]>["stage"]): boolean {
  return stage === "open" || stage === "planned";
}

/**
 * What makes a stand-off a dispute for the deciding agent, in words, or null when it is none (A11-290, A11-553): the worker kept its code and answered a stale block (a stand-off the board opened itself), the ticket's Decisions changed and the re-review, which
 * had them, stayed not convinced (a reviewer that denies a Decision it was given is the deciding agent's to answer at once), or the worker's reply disputes a decision of the plan or the ticket.
 * @param context the pool
 * @param entry the run whose stand-off is read
 * @param standoff the stand-off of the run
 */
async function decisionAtIssue(context: PoolContext, entry: Entry, standoff: NonNullable<Entry["standoff"]>): Promise<string | null> {
  if (standoff.contested === true) return "the worker contests the review and pushed nothing";
  if (standoff.decisions !== null) return "the ticket's Decisions changed and the re-review stayed not convinced";
  const disputed = disputedDecision(standoff.reply === null ? [] : [standoff.reply], [await planDecisions(context, entry.ticket.key) ?? "", decisionsWithoutAutomatic(entry.ticket.description) ?? ""]);
  return disputed === null ? null : `the worker's reply disputes a decision: ${disputed}`;
}
