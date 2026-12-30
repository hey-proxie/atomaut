/**
 * Why a pull request may not be merged: its mergeability and the newest run of each of its checks. Pure.
 */

import { newestPerName } from "../../ci/newest-check-run.ts";
import type { QueuePull } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { RollupCheck } from "./refusal.types.ts";

/**
 * Why a PR may not be merged, or null when it may.
 *
 * MERGEABLE and the check rollup are separate questions and both must be asked: a PR can be free of
 * conflicts and still failing, and it can be green and still conflicting. Reporting one as the other is
 * how "it looked ready" happens.
 * Only the newest run per check name counts, because the raw rollup keeps superseded runs, and a replaced failing run would block a green PR.
 * No checks at all is not green: a PR with no run cannot be told from one whose workflow never triggered.
 *
 * @param pr the pull request as the queue reads it
 * @param pr.number the pull request's number
 * @param pr.mergeable GitHub's mergeability: CONFLICTING, UNKNOWN or MERGEABLE
 * @param pr.mergeStateStatus GitHub's merge state
 * @param pr.isDraft whether the pull request is a draft
 * @param pr.statusCheckRollup the checks on its head, superseded runs included
 */
export function refusalFor(pr: Pick<QueuePull, "number" | "mergeable" | "mergeStateStatus" | "isDraft" | "statusCheckRollup">): string | null {
  if (pr.isDraft) return "draft";
  if (pr.mergeable === "CONFLICTING") return "conflicts with main — its OWNER rebases it, not the dispatcher";
  if (pr.mergeable === "UNKNOWN") return "GitHub has not computed mergeability yet — ask again in a moment";
  return checksRefusal(pr.statusCheckRollup ?? []);
}

function checksRefusal(rollup: RollupCheck[]): string | null {
  const checks = newestPerName(rollup);
  if (checks.length === 0) return "no checks have run — a PR with no run is not a green PR";
  const bad = checks.filter((c) => c.conclusion && !["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c.conclusion));
  if (bad.length > 0) return `checks failing: ${bad.map((c) => c.name ?? "?").join(", ")}`;
  const pending = checks.filter((c) => !c.conclusion);
  if (pending.length > 0) return `${pending.length} check(s) still running`;
  return null;
}
