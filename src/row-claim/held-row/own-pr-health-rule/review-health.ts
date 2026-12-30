/**
 * The review verdict standing on each open pull request, read once for the whole queue.
 */

import { gh } from "../../../merge-guard/lookups.ts";
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import type { PrCommit } from "../../index.types.ts";
import type { GhRunner } from "../../overlap/claim-b4-eligibility.types.ts";
import { authorCommitsSinceRefusal } from "../refusal-answer-reading.ts";
import { CHANGES_REQUESTED, disputeAtHead } from "../review-dispute-reading.ts";
import { escalateDisputeToCeo } from "./dispute-escalation.ts";
import type { LookupSeams } from "./held-row-facts.types.ts";
import type { RowFacts } from "./in-build.types.ts";
import type { PrReviewHealth, StderrCarrier } from "./review-health.types.ts";
import type { RowsLookupSeams } from "./row-pulls.types.ts";

/**
 * How many open pull requests one review-health read takes. `gh pr list` defaults to thirty, a window nobody can see: a session's own pull request falling past it would read as no refusal, and the clause would go quiet exactly when the queue is busiest. Two hundred is far past what the repository carries, and `row-claim` already reads every open pull request once for B4's file overlap, so this read costs no extra call.
 */
export const OPEN_PR_LIMIT = 200;

/**
 * It is not made when no held row has an open pull request, so the refusal B2 has always made costs the same calls as before. A failed read refuses nothing, because this clause can only ever create a refusal, so an unanswerable read must not manufacture one.
 *
 * @param rows the held rows, with their facts
 * @param dependencies the seams the read runs through
 * @param dependencies.run runs a `gh` command and returns what it printed
 * @param dependencies.repo the tracker the pull requests are read from
 */
export function withReviewHealth(rows: RowFacts[], dependencies: RowsLookupSeams): RowFacts[] {
  if (rows.every((row) => row.openPrNumber === undefined)) return rows;
  const health = lookupOpenPrReviewHealth(dependencies);
  if (health === null) return rows;
  const byNumber = new Map(health.map((pr) => [pr.number, pr]));
  const reviewed = rows.map((row) => {
    const review = row.openPrNumber === undefined ? undefined : byNumber.get(row.openPrNumber);
    return review === undefined ? row : { ...row, openPrReview: review };
  });
  for (const row of reviewed) escalateDisputeToCeo(row, dependencies);
  return reviewed;
}

/**
 * Every open pull request's review health: one `pr list` over the whole queue, never one per held row, because a per-row read would undo the measurement that justified removing the per-row calls. It reads `commits` only for each pull request that is `CHANGES_REQUESTED`.
 * A failure is logged, because a `null` read makes B2 refuse nothing, which is right for an unanswerable read but wrong to do silently. The log names GitHub's own reason, because that is what turns a diagnosis from hours into minutes.
 *
 * @param where the seams the read runs through
 * @param where.run runs a `gh` command and returns what it printed
 * @param where.log the log a failed read is written to
 * @param where.repo the tracker whose pull requests are read, since a row's pull request is the one its own tracker names
 */
export function lookupOpenPrReviewHealth({ run = gh, log = (line) => process.stderr.write(`${line}\n`), repo: repository = REPO }: LookupSeams = {}): PrReviewHealth[] | null {
  try {
    return readOpenPrReviewHealth(run, repository);
  } catch (error) {
    log(`B2 review-health read FAILED: ${reasonOf(error)}; claims are not being checked for unanswered refusals`);
    return null;
  }
}

function readOpenPrReviewHealth(run: GhRunner, repository: string): PrReviewHealth[] {
  const parsed = rows().openPullReviewsOf({ repo: repository, limit: OPEN_PR_LIMIT, run });
  return parsed.map((pr) => {
    const isRefused = pr.reviewDecision === CHANGES_REQUESTED;
    return { number: pr.number, head: pr.headRefOid ?? "",
      reviewDecision: pr.reviewDecision ?? null, dispute: disputeAtHead(pr),
      authorCommitsSinceReview: authorCommitsSinceRefusal({ ...pr, commits: isRefused ? commitsOf(pr.number, run, repository) : [] }) };
  });
}

/**
 * The one place `commits` is read, per pull request: `authorCommitsSinceRefusal` returns zero without a refusal, so only a pull request GitHub reports as `CHANGES_REQUESTED` needs it. The list read cannot include `commits`, because GitHub refuses the whole query when it does.
 *
 * @param number the pull request's number
 * @param run runs a `gh` command and returns what it printed
 * @param repository the tracker the pull request is in
 */
function commitsOf(number: number, run: GhRunner, repository: string): PrCommit[] {
  return rows().commitsOfPull({ repo: repository, number, run });
}

/**
 * What GitHub said, rather than what `execFileSync` wrapped it in: a refused query's reason is on the error's `stderr`, and `message` only says the command failed.
 *
 * @param error the error a `gh` call threw
 */
function reasonOf(error: unknown): string {
  const stderr = (error as StderrCarrier | null)?.stderr;
  const text = String(stderr ?? "").trim() || (Error.isError(error) ? error.message : String(error));
  return text.replaceAll(/\s+/g, " ");
}
