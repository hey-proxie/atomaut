// @ts-check
/** Queues the round that merges the base into the pull requests a sweep found a real conflict in. */
import { parsePull } from "../../board-view/pull-url.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { baseMergeLines } from "../../pool-settle/pool-outcome.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { reviewRound } from "../../queue/queue-entries-and-outcomes/resumed-rounds.ts";
import { conflictFields, conflictRoundFeedback, isConflictRoundLeft } from "../../queue/rounds/queue-conflict-rounds.ts";
import { scopedRound } from "../../queue/rounds/round-scope.ts";
import { logEvent, shortReason } from "../../queue/run-log.ts";
import { onStepBelow } from "../../queue/steps/queue-stacked-step.ts";
import { conflictLine } from "../../worker-files/worker-files.ts";
import type { KeptRoundInput } from "./conflict-round.types.ts";
import type { OpenPull } from "./kept-reads.types.ts";
import { doesTakeRound } from "./run-standing.ts";

/**
 * Queue the round for the pull requests this sweep found a real conflict in. The record of those the run could not take a round for is dropped, so the next sweep decides again.
 * A pass of the pool that is filling slots holds the queue's entries from before this await: replacing a queued entry under it would start its old brief as the round.
 * @param context the pool's context
 * @param key the ticket's key
 * @param ready the open pull requests with a real conflict
 */
export function startRound(context: PoolContext, key: string, ready: readonly OpenPull[]): boolean {
  if (ready.length === 0) return false;
  const queue = context.store.get();
  const round = context.tickState.busy ? queue : keptPullRound(queue, key, { pulls: ready.map(({ url }) => ({ repo: parsePull(url)?.repo ?? "", url })), feedback: roundFeedback(context, ready), now: context.now(), on: Object.fromEntries(ready.map(({ url }) => [url, { base: context.baseMerges.get(url)?.baseSha ?? null, files: context.baseMerges.get(url)?.files }])) });
  if (round === queue) {
    for (const { url } of ready) context.baseMerges.delete(url);
    return false;
  }
  context.store.set(round);
  return true;
}

/**
 * The round that merges the base into pull requests of the ticket's earlier steps that conflict, ahead of whatever the ticket was queued for. A step stacked on the open pull request below it, queued and never started, has no branch of its own yet: its round works on the lower step's branch; one that has run or started holds its own branch in its worktree. PURE.
 * A queued entry is replaced by a review round over `pulls`, and itself stashed as the round's `afterRound`; a finished one is replaced by a review round over its own open pull requests and `pulls`. The round counts as
 * not one of the board's own, unless its base has not moved since the last conflict round on a pull request, and logs a `round` of cause `conflict`. The queue as it was when the run cannot take one: it is gone, it holds a workspace, it is a round already, or its base did not move and the board's rounds are used up.
 * @param queue the queue to change
 * @param key the ticket's key
 * @param given the conflicting pull requests the round answers, the lines it is asked with, the time it is queued, and the base and files of each
 * @param given.pulls the conflicting pull requests the round answers
 * @param given.feedback the lines the round is asked with
 * @param given.now the time the round is queued
 * @param given.on the base and the files of each conflicting pull request, as the listing found them
 */
export function keptPullRound(queue: Queue, key: string, given: Readonly<KeptRoundInput>): Queue {
  const { pulls, feedback, now, on } = given;
  const entry = find(queue, key);
  if (entry === undefined || !doesTakeRound(entry) || !isConflictRoundLeft(entry, on)) return queue;
  const { stepBase } = entry;
  const below = stepBase !== undefined && entry.phase === "queued" && stepBase.started !== true && pulls.some(({ url }) => url === stepBase.url);
  const review = [...(entry.phase === "finished" ? openPulls(entry) : []), ...pulls].filter(({ url }, at, all) => all.findIndex((pull) => pull.url === url) === at);
  const made: Entry = { ...reviewRound(entry, review, now), feedback: conflictRoundFeedback(queue, entry, { on, feedback }), ...conflictFields(entry, on), ...(entry.phase === "queued" && { afterRound: entry }) };
  const round = scopedRound(below ? onStepBelow(made, stepBase) : made, entry, Object.keys(on).join("\n"));
  const queued = { ...queue, entries: [...queue.entries.filter((candidate) => candidate.ticket.key !== key), round] };
  return logEvent(queued, key, { at: now, body: { kind: "round", cause: "conflict", reason: shortReason(round.feedback ?? feedback) } });
}

/**
 * The lines of the round for conflicting pull requests whose merge found a real conflict: each one's conflict line, then the files and the command.
 * @param context the pool's context
 * @param ready the open pull requests with a real conflict
 */
function roundFeedback(context: PoolContext, ready: readonly OpenPull[]): string {
  return ready.flatMap(({ url, read }) => [conflictLine(url, read.base), ...baseMergeLines(read.base, context.baseMerges.get(url)?.files ?? null)]).join("\n");
}
