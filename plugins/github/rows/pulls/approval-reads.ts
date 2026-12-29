import type { ApprovalFacts, ApprovalReview as Review, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { ComparedCommits, PullHeadRead } from "./approval-reads.types.ts";

/**
 * WHAT `approvalHeadReasons` NEEDS for pull request `number` of `repo`, or `null` for "could not ask": a refused `run` or an answer that does not
 * parse. `null` is never "covered", and never "no approvals".
 * @param pull the pull request to read
 * @param pull.repo the repository it is in
 * @param pull.number the pull request's number
 * @param pull.head the head commit the approvals are measured against
 * @param run the `gh` the reads go through, as the caller hands it in; this file spawns nothing
 */
export function approvalFactsOf(
  { repo, number, head }: PullHeadRead, run: RowsRun,
): ApprovalFacts | null {
  try {
    return approvalFactsRead({ repo, number, head }, run);
  } catch (error) {
    void error;
    return null;
  }
}

function approvalFactsRead({ repo, number, head }: PullHeadRead, run: RowsRun): ApprovalFacts {
  const reviews = jsonLinesOf<Review>(run(["api", `repos/${repo}/pulls/${number}/reviews`, "--paginate", "--jq",
    ".[] | {reviewer: .user.login, state, commitId: .commit_id, submittedAt: .submitted_at}"]));
  const commitsOf = (range: string) => jsonLinesOf<ComparedCommits>(run(["api", `repos/${repo}/compare/${range}`, "--paginate",
    "--jq", "{status, commits: [.commits[] | {sha, parents: [.parents[].sha]}]}"]));
  const ownShas = commitsOf(`main...${head}`).flatMap((page) => page.commits.map((c) => c.sha));
  const approvals = latestApprovals(reviews).map((review) => approvalSince(review, commitsOf(`${review.commitId}...${head}`)));
  return { ownShas, approvals };
}

function jsonLinesOf<Line>(out: string): Line[] {
  return out.split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

function approvalSince(review: Review, pages: ComparedCommits[]): ApprovalFacts["approvals"][number] {
  const isAncestor = ["ahead", "identical"].includes(pages[0]?.status);
  return { reviewer: review.reviewer, commitId: review.commitId, sinceApproval: isAncestor ? pages.flatMap((page) => page.commits) : null };
}

/**
 * The state each reviewer's NEWEST opinionated review leaves them in: only APPROVED survives as an approval.
 * @param reviews the reviews of one pull request, in any order
 */
export function latestApprovals(reviews: Review[]): Review[] {
  const opinions = reviews
    .filter((r) => ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state))
    .toSorted((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  const latest = new Map<string, Review>();
  for (const review of opinions) latest.set(review.reviewer, review);
  return latest.values().filter((r) => r.state === "APPROVED").toArray();
}
