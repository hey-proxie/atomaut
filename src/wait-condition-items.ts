/**
 * Split out of `src/wait-condition.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: STALE_WAIT_GRACE_MINUTES, WaitItem, setterOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { LANE_PREFIX, LANE_ANY_LABEL } from "./project-vocabulary.ts";

/**
 * How long a wait whose condition has become true may stand before `ceo` is told. A JUDGMENT, not a percentile: 15 ticks of the
 * 2-minute work tick, so the setter's own order (#2167's queue depth permitting) has had its chance first. MOVE IT WITH EVIDENCE.
 */
export const STALE_WAIT_GRACE_MINUTES = 30;

/**
 * One open row or pull request as the wait readers see it. `blockers` are the numbers of the OPEN rows its native `blockedBy` edge names (#4005). `updatedAt` is epoch ms and the QUIET SINCE of the item, `null` when it was not read. `repoKey` and `repo` are set for an item of a repository other than the first (`owner/repo`, as the gate tagged it).
 */
export type WaitItem = { kind: "pr" | "row", number: number, repoKey?: string, repo?: string, labels: string[], body: string, comments: { body: string, createdAt: number }[], openBlockers: number, blockers?: number[], updatedAt: number | null };

/**
 * WHO MUST REMOVE THE WAIT: the session whose `hold:` label it is; else the row's lane owner; else `product-manager`, the first
 * reader for rows and process (`org-routing-and-timers.md`). `lane:any` is nobody's.
 * @param item @returns {string}
 */
export function setterOf(item: WaitItem): string {
  const hold = item.labels.find((label) => label.startsWith("hold:"));
  if (hold) return hold.slice("hold:".length);
  const lane = item.labels.find((label) => label.startsWith(LANE_PREFIX) && label !== LANE_ANY_LABEL);
  return lane ? lane.slice(LANE_PREFIX.length) : "product-manager";
}
