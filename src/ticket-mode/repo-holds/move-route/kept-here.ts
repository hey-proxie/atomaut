// @ts-check
/** Why a ticket stays on this board: only one with nothing to lose is moved, and a live run is left alone. */

import { isBeingPublished } from "../../board-view/pull-status-and-notes/publish-state.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { isLive } from "../../queue/queue-entries-and-outcomes.ts";
import type { MoveRouteDependencies } from "../move-route.types.ts";
import { startedWorkOf } from "../owning-board.ts";

/**
 * Why the ticket stays here, or undefined when it can be moved: a run that is live, a talk session or being published, work its run has done that the move would lose, or a tracker that could not then close it.
 *
 * @param dependencies the tracker and the queue
 * @param key the ticket's key
 * @param entry its run, when it has one
 */
export function keptHereRefusal(dependencies: MoveRouteDependencies, key: string, entry: Entry | undefined): string | undefined {
  const { source, store } = dependencies;
  if (entry !== undefined && isLive(entry)) return `${key} is ${entry.phase}: stop its run first`;
  if (entry?.talk === true) return `${key} has a talk session queued: remove it first`;
  if (entry !== undefined && isBeingPublished(entry, store.get().publish)) return `${key}'s pull requests are being published: move it once the publish run has ended`;
  const work = entry === undefined ? undefined : startedWorkOf(entry);
  if (work !== undefined) return `${key} has ${work}, and cancelling its ticket would drop the run that answers for that work`;
  const canClose = source.comment !== undefined && source.setState !== undefined;
  return canClose ? undefined : `this instance's tracker cannot comment on ${key} and move its state`;
}
