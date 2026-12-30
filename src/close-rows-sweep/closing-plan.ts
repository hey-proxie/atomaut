/**
 * What the sweep does about one merged pull request: the plan its closing references give, or the one its `Closes: none` names.
 * Imports are relative: the close job runs with no install or build.
 */

import { closurePlan, planClosesNone } from "../close-rows-for-merged-pr/close-rows-for-merged-pr.ts";
import type { ClosesNonePlan } from "../close-rows-for-merged-pr/closure-plan.types.ts";
import { isLivePullRequest, pullRequestNotRowLine } from "../close-rows-for-merged-pr/declared-row-lookups.ts";
import type { BuildRow } from "../close-rows-for-merged-pr/verify-row.types.ts";
import { rows } from "../plugins/rows.ts";
import type { ClosesNoneSweepFacts, OwnRowPlan, PlannedPr } from "./closing-plan.types.ts";
import type { ClosingRead } from "./closing-read.types.ts";
import { gh } from "./code-host-call.ts";

export function planOfMergedPr(number: number, repository: string, read: ClosingRead): PlannedPr | null {
  const { issues, builds, prMergedAt, headRefName, prBody } = read;
  const plan = closurePlan(issues, { prMergedAt });
  if (!plan.none) return { plan, unreadable: [], leftover: undefined };
  const own = closesNoneOwnRowPlan({ number, repo: repository, prMergedAt, headRefName, prBody }, builds);
  if (own === null) return null;
  return { plan: own.plan, unreadable: own.unreadable, leftover: own.leftover };
}

/**
 * The sweep's reading of a `Closes: none` that names the PR's own row, the row the branch was built for: it is weighed with the dispatch path's own planClosesNone.
 * It reads only that reason; the dispatch path's body fallback is not part of it. Null when the PR names no row of its own or names one nobody holds, which is logged and left alone.
 * @param pr the merged pull request as the sweep read it
 * @param pr.number the PR's number
 * @param pr.repo the repository as owner/name
 * @param pr.prMergedAt when the PR merged, null when unread
 * @param pr.headRefName the PR's branch name, null when unread
 * @param pr.prBody the PR's body
 * @param builds the build rows read so far, kept for the verify row
 */
function closesNoneOwnRowPlan({ number, repo: repository, prMergedAt, headRefName, prBody }: ClosesNoneSweepFacts,
  builds: Map<number, BuildRow | null>): OwnRowPlan | null {
  const own = planClosesNone({ prMergedAt, prBody, headRefName, prRepo: repository, rowsRepo: repository }, declaredRowLookup(repository, builds), (n) => isLivePullRequest(n, repository));
  if (own.kind !== "plan") return noteNoRowToClose(number, own);
  console.log(`SWEEP: #${number} GitHub resolved NO closing reference, but its \`Closes: none\` reason names #${own.leftover.number}, the row this branch was built for.`);
  for (const n of own.unreadable) console.log(`SWEEP: #${n} COULD NOT BE READ -- declared, not closed.`);
  return { plan: own.plan, leftover: own.leftover, unreadable: own.unreadable };
}

function noteNoRowToClose(number: number, own: ClosesNonePlan): null {
  if (own.kind === "pull-request") console.log(pullRequestNotRowLine("SWEEP", own.number));
  else if (own.kind === "unclaimed") console.log(`SWEEP: #${number}'s \`Closes: none\` names #${own.number}, which is open and not claimed -- nobody holds it, so it is left (a11ign/agent-org#750).`);
  return null;
}

function declaredRowLookup(repository: string, builds: Map<number, BuildRow | null>) {
  return (rowNumber: number) => {
    try {
      return declaredRowOf(repository, rowNumber, builds);
    } catch (error) {
      console.log(`SWEEP: could not read declared #${rowNumber} -- ${Error.isError(error) ? error.message : error}`);
      return null;
    }
  };
}

function declaredRowOf(repository: string, rowNumber: number, builds: Map<number, BuildRow | null>) {
  const read = rows().declaredBuildRowOf({ repo: repository, number: rowNumber, run: gh });
  if (read === null) return null;
  builds.set(read.row.number, read.build);
  return read.row;
}
