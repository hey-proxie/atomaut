/** The open pull request list: its page sizes, the `--json` fields it asks, the list read without conditional GETs, and the checks-pending reading of a rollup. */
import { newestPerName } from "../../../ci/newest-check-run.ts";
import { rows } from "../../../plugins/rows.ts";
import type { GhRun } from "../../index.types.ts";
import { stillRunning } from "../../pr-state.ts";
import { withPagedFiles } from "./paged-pr-files.ts";

/**
 * #3674: THE OPEN LIST IS ASKED AT THE SMALLEST PAGE THAT CAN BE COMPLETE, AND AT `OPEN_PRS_LIMIT` ONLY WHEN IT WAS NOT. The request's price is
 * the size of the page it asks for times the nested connections each pull request carries (comments, labels, files, reviews, closing issues,
 * check contexts), NOT the number of pull requests that answer: at 100 it costs 7 GraphQL points and at 20 it costs 1, MEASURED 2026-10-05 by
 * replaying the query `gh` sends (`GH_DEBUG=api`) with `rateLimit { cost }`, the same answer for every repository. The gate asked 100 of each
 * of six code repositories every two minutes, and they held 1, 1, 0, 0, 0 and 0 open pull requests: 42 of the run's 49 `pr list` points.
 * A page that comes back FULL may have been cut, so it is asked again at the limit; a page with room left is the whole list, and no pull
 * request can fall out of it silently, which is the property the 100 was chosen for.
 */
export const OPEN_PRS_FIRST_PAGE = 20;

/** How many open pull requests one repository's list can hold before the gate stops seeing the oldest (as it always has: `gh`'s own `--limit`). */
export const OPEN_PRS_LIMIT = 100;


/**
 * `readPrs` as the gate has always asked it, and what every fallback of the conditional read is: the flag off, a REST read that failed, a list that may be cut.
 * @param run how `gh` is run
 */
export function readPrsAsListed(run: GhRun): any[] | null {
  try {
    return listedPrsWhole(run);
  } catch {
    return null;
  }
}

function listedPrsWhole(run: GhRun): any[] | null {
  const first = JSON.parse(run(openPrsArguments(OPEN_PRS_FIRST_PAGE)));
  const parsed = Array.isArray(first) && first.length >= OPEN_PRS_FIRST_PAGE ? JSON.parse(run(openPrsArguments(OPEN_PRS_LIMIT))) : first;
  return Array.isArray(parsed) ? withPagedFiles(parsed, { run }) : null;
}

/**
 * @returns `gh`'s arguments for the open list, newest `limit` first
 * @param limit how many pull requests the list asks for
 */
function openPrsArguments(limit: number): string[] {
  return rows().openPullListArgs(limit, prFields());
}

/**
 * Each open pull request with `checksPending`: a check of its NEWEST run per name is still running. The idle-claimant reading counts that as a wait
 * (#2999), and it is decided HERE, through `newestPerName` and `stillRunning`, so there is one reader of the rollup and one meaning of "running".
 * @param prs the open pull requests, each as `gh` listed it
 */
export function withChecksPending(prs: any[]) {
  return prs.map((pr) => ({ ...pr, checksPending: newestPerName(pr?.statusCheckRollup ?? []).some(stillRunning) }));
}

/**
 * @returns the `--json` fields of a pull request: the open list's, and one pull request's alike. Every name rides on the same `pr list` call, with no second request.
 * `reviewDecision` is what GitHub merges on, so a queue read needs it too. `mergeStateStatus` and `mergeable` say whether a pull request conflicts with `main`; GitHub may answer `UNKNOWN`, which `conflictStateOf` reads as unread, never as clean.
 * `headRefName` names the branch a claimed row asks about, and `title` is the third rung of `ownsPr`. `isCrossRepository` and `headRepository` say whether a pull request comes from a fork, which the reviewer's trust depends on.
 * `reviews` is read rather than `latestReviews`, because only `reviews` carries the commit each review was posted at. `closingIssuesReferences` is what GitHub will close, `createdAt` is how long a condition has stood, and `updatedAt` is the quiet since a wait began.
 */
export function prFields(): string {
  return "number,isDraft,headRefOid,baseRefName,statusCheckRollup,author,comments,labels,files,changedFiles,body,"
      + "reviewDecision,"
      + "headRefName,"
      + "title,"
      + "isCrossRepository,headRepository,"
      + "mergeStateStatus,mergeable,"
      + "reviews,"
      + "closingIssuesReferences,createdAt,updatedAt";
}
