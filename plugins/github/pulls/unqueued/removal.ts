/** What the merge queue last did to a pull request, read from its timeline's events (contract 5.6, HEY-396). PURE. */
import type { LastQueueRemoval } from "../../../../src/plugins/contracts/code-host-unqueued.types.ts";

/** The login GitHub names as the actor when the queue removes a pull request itself. */
const QUEUE_ACTOR = "github-merge-queue";

const REMOVAL = "RemovedFromMergeQueueEvent";

/** The events that move a head: a commit and a force push. */
const HEAD_MOVES: ReadonlySet<unknown> = new Set(["PullRequestCommit", "HeadRefForcePushedEvent"]);

/** A timeline event as the query returns it. */
export type TimelineEvent = Record<string, any>;

/**
 * The newest removal among `events` (oldest first), with the event it is read from, or null when there is none or the newest is the merge.
 * @param events the timeline's events
 */
export function lastRemovalOf(events: readonly TimelineEvent[]): Readonly<{ removal: LastQueueRemoval; event: TimelineEvent }> | null {
  const at = events.findLastIndex((event) => event.__typename === REMOVAL);
  if (at === -1) return null;
  const removal = removalOf(events[at], { headMoved: events.slice(at + 1).some((later) => HEAD_MOVES.has(later.__typename)) });
  return removal === null ? null : { removal, event: events[at] };
}

/**
 * The removal a `RemovedFromMergeQueueEvent` says, or null for one that is the merge itself (reason `merged`) or names no time.
 * @param event the removal event
 * @param since what happened after it
 * @param since.headMoved whether the head moved since
 */
export function removalOf(event: TimelineEvent, { headMoved }: Readonly<{ headMoved: boolean }>): LastQueueRemoval | null {
  if (typeof event.createdAt !== "string" || event.reason === "merged") return null;
  const login: unknown = event.actor?.login;
  return { at: event.createdAt, reason: typeof event.reason === "string" ? event.reason : "unknown", by: typeof login === "string" && login !== QUEUE_ACTOR ? login : null, headMoved };
}
