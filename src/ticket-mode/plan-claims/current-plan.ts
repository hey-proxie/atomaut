// @ts-check
/**
 * The rule for which of a ticket's plan files is its current plan (HEY-587). `currentPlanOf` (`plan-file-reading.ts`) reads the files and asks it, and every reader of a plan asks that.
 *
 * A ticket planned again under another file name holds both plans until the superseded one is moved out, and the tracker can hold both for good, so the first name says nothing. The current plan is the one of the ticket's last
 * `planned` event. That event records no file, but the attach that logs it writes the board's stamp into the file, so the stamp's time stands for it. It also covers an amended plan, which logs no event, and `pr:open`, which has no queue.
 */
import { basename } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { PlanCandidate, RankedPlan } from "./current-plan.types.ts";
import { parseStamp } from "./plan-stamp.ts";

/**
 * The title a downloaded file was attached under: the tracker may put a counter in front of it (`attachment-3-<title>`). PURE.
 * @param path the downloaded file
 */
export const titleOfDownload = (path: string): string => basename(path).replace(/^attachment-\d+-/, "");

/**
 * Whether the file at `path` is a plan: its title matches `plan`. A yes or no about one file, and no choice among several. PURE.
 * @param path the file
 * @param plan the pattern a plan file's title matches
 */
export const isPlanFile = (path: string, plan: string): boolean => new RegExp(plan).test(titleOfDownload(path));

/**
 * The path of the current plan among `candidates`, or null when there is none: the one whose stamp has the latest time (when the ticket was read, else when it was updated). A stamped plan comes before an unstamped one;
 * with no stamp, or equal times, the newest file time wins, then the last name. PURE.
 * @param candidates the plan files that may be current
 */
export function latestPlanOf(candidates: readonly PlanCandidate[]): string | null {
  return candidates.map(rankedOf).toSorted(byCurrency).at(-1)?.path ?? null;
}

function rankedOf({ path, text, writtenAt }: PlanCandidate): RankedPlan {
  const stamp = parseStamp(text);
  const time = Date.parse(stamp?.ticketRead ?? stamp?.updatedAt ?? "");
  return { path, isStamped: stamp !== null, stampedAt: Number.isNaN(time) ? 0 : time, writtenAt };
}

/** Orders the plan `left` against the plan `right`, from the most superseded to the current one. PURE. */
const byCurrency = (left: RankedPlan, right: RankedPlan): number =>
  Number(left.isStamped) - Number(right.isStamped) || left.stampedAt - right.stampedAt || left.writtenAt - right.writtenAt || compareCodeUnits(basename(left.path), basename(right.path));
