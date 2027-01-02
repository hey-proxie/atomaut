// @ts-check
/**
 * Which runs have their ticket's text followed: the runs a change in a description or in the Decisions can still do something to.
 */

import type { PullRead } from "../../board-view/pull-reviews/pull-review-state.types.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { isPlanning } from "../../pool/pool-state.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { doesResumeStoppedSession } from "../../queue/waits/queue-blocker-wait.ts";
import { doesFollowDecisions, doesHoldSessionDecisions, isToldNoChange } from "../pool-decisions-change.ts";
import { canReplan } from "./plan-staleness.ts";

/** Whether the reviewer waits on the ticket's Decisions for the head `read` found: it blocked it, or asks a decision on it (HEY-82), posted or not. PURE. */
const isAwaitingDecisions = (read: PullRead | undefined): boolean => read?.verdict === "changes requested" || read?.verdict === "needs a decision" || read?.decision !== undefined;

/**
 * Whether a finished run holds an open pull request whose head the reviewer has blocked (A11-250) or asks a decision on (HEY-82): a change to its ticket's Decisions may answer that, so the run's copy of the text is kept current.
 * @param context the pool's context
 * @param entry the run
 */
export const hasBlockedPull = (context: PoolContext, entry: Entry): boolean =>
  entry.phase === "finished" && openPulls(entry).some(({ url }) => isAwaitingDecisions(context.pullReads.get(url)));

/**
 * The runs whose descriptions are followed: queued work runs with a stamped plan, live runs whose text is known and whose agent is not planning (A11-167), finished runs that hold a blocked pull request, whose
 * Decisions the reviewer re-reads (A11-250), finished runs with a pull request open, whose Decisions start a round when they gain lines (A11-305), talk sessions and planner's rounds on one, whose new Decisions are held (HEY-348, HEY-380), and rounds queued to answer one, which take the next free slot when they do (HEY-135). A run that competes is not watched: it is planned again, if its text changed, when it starts after.
 * @param context the pool's context
 */
export function watchedKeys(context: PoolContext): string[] {
  const { store } = context;
  const watched = store.get().entries.filter((entry) => {
    if (entry.competing !== undefined) return false;
    if (isToldNoChange(entry)) return isWatchedUntold(entry);
    if (entry.review !== undefined && entry.phase === "queued") return doesFollowDecisions(entry) || isWaitingOnDecision(entry);
    if (hasBlockedPull(context, entry) || doesFollowDecisions(entry) || isWaitingOnDecision(entry)) return true;
    if (entry.phase === "queued") return entry.plan === undefined && entry.plannedAgainst !== undefined && !doesResumeStoppedSession(entry) && canReplan(context);
    return entry.phase === "running" && entry.briefedAgainst !== undefined && !isPlanning(context, entry);
  });
  return [...new Set(watched.map(({ ticket }) => ticket.key))];
}

/** Whether the run `entry`, whose open session is told of no change, is watched: to hold its decisions, or, for a queued planner's round that waits on other tickets, to end that wait. PURE. */
const isWatchedUntold = (entry: Entry): boolean => doesHoldSessionDecisions(entry) || (entry.talk !== true && isWaitingOnDecision(entry));

/** Whether the queued run `entry` is held by a wait its worker declared on other tickets, and the text the worker was last given is known: a decision the ticket gains after that ends the wait (HEY-248). PURE. */
export const isWaitingOnDecision = (entry: Entry): boolean => entry.phase === "queued" && (entry.stoppedForBlocker?.keys.length ?? 0) > 0 && entry.briefedAgainst !== undefined;
