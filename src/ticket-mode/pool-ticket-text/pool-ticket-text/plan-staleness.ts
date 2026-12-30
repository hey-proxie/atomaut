// @ts-check
/**
 * Whether a queued run's stamped plan still holds against its ticket as it reads now, and why not. One rule for the stale mark and the re-plan.
 */

import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { changeApartFromRecords, isSameApartFromRecords, withoutBoardRecords } from "../../decisions/board-records.ts";
import { isPlanKept } from "../../decisions/decisions-change.ts";
import { withoutDecisions } from "../../decisions/ticket-decisions.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { doesResumeStoppedSession } from "../../queue/waits/queue-blocker-wait.ts";
import { descriptionHash } from "../../ticket-source/ticket-read.ts";
import type { ReplanningContext } from "../pool-ticket-text.types.ts";
import { unnamedFindings } from "./blocker-findings.ts";
import type { Staleness,StaleReason } from "./plan-staleness.types.ts";

/**
 * Whether this machine can write a stale plan again: it has a planner, and the tracker detaches a plan.
 * @param context the pool's context
 */
export const canReplan = (context: PoolContext): context is ReplanningContext => context.settings.planner !== null && hasFeatures(context.source, "detachPlan");

/**
 * Why a queued run's stamped plan must be written again against `fresh`, or null when it holds: the description changed, a blocker's findings reached the run after the plan was written, or a merged pull request split or removed a file the plan names (`moved`, HEY-444). The board's own entries (`records`) make no plan stale. PURE.
 * A run the board stopped while it worked resumes its own session; its worker was told of a change as it happened (A11-169), and reads its blockers' work in its brief (A11-272).
 * @param entry the queued run
 * @param fresh the ticket as it reads now
 */
export function staleReason(entry: Entry, fresh: Ticket, { records, moved }: Staleness): StaleReason | null {
  if (doesResumeStoppedSession(entry)) return null;
  const areAllRenamed = moved.every(({ to }) => to !== null);
  if (entry.plannedAgainst === undefined) return areAllRenamed ? null : "moved";
  if (isDescriptionStale(entry, fresh.description, records)) return "description";
  if (unnamedFindings(entry).length > 0) return "findings";
  return areAllRenamed ? null : "moved";
}

export const STALE_WORDS: Readonly<Record<StaleReason, string>> = {
  description: "the ticket changed since it was written",
  findings: "a blocker's findings reached it after it was written",
  moved: "a merged pull request split or removed a file it names",
};

/**
 * Whether the description `now` makes the plan stamped on `entry` stale: it is not the text the plan was written against, and the change is not one the run goes on through (HEY-248). A run with a merged plan step keeps its plan when only its
 * Decisions changed and none of the new ones starts with `Re-plan`: its brief carries the whole ticket and says a decision overrides the plan, so it starts its next step on the plan it has. A run with no merged step is planned again on any change, but a recorded Start anyway (HEY-297).
 * One predicate for the stale mark and the re-plan, so a card never says a plan is stale when it will not be planned again. The board's own entries (`records`) make no plan stale. PURE.
 */
export function isDescriptionStale(entry: Entry, now: string, records: readonly string[]): boolean {
  const stamp = entry.plannedAgainst;
  if (stamp === undefined || stamp.hash === descriptionHash(now) || isSameApartFromRecords(stamp.description, now, records)) return false;
  const mergedSteps = entry.steps?.length ?? 0;
  const isOnlyDecisions = withoutDecisions(withoutBoardRecords(stamp.description, records)) === withoutDecisions(withoutBoardRecords(now, records));
  return !(isOnlyDecisions && isPlanKept(changeApartFromRecords(stamp.description, now, records), mergedSteps));
}
