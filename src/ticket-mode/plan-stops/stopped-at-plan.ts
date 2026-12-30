/** A planning run that stopped for a person (HEY-499): its planner has finished, and only its workspace is left of it. PURE. */
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import { isParked } from "../board-view/waits/crashed-blockers.ts";

/** The outcomes a plan stops on: the planner's question or a refused plan, and a planning run that ended with none. */
const PLAN_STOPS: ReadonlySet<string> = new Set(["needs-human", "no-outcome"]);

/**
 * Whether `entry` is a planning run, not a talk session, that is finished, still holds its workspace and stopped at its plan. PURE.
 * @param entry the ticket's run
 */
export const isStoppedAtPlan = (entry: ViewEntry): boolean => isParked(entry) && entry.plan !== undefined && entry.talk !== true && PLAN_STOPS.has(entry.outcome?.kind ?? "");

/**
 * Whether `entry` stopped at its plan and the board has recorded no worktree for it, so that Retry takes it without a Close first. What reads this cannot read a worktree, so a recorded one counts as holding work. PURE.
 * @param entry the ticket's run
 */
export const isStoppedWithNoWorktree = (entry: ViewEntry): boolean => isStoppedAtPlan(entry) && (entry.repos ?? []).length === 0;
