/**
 * Reads whether two named reviewers disagree at one head of a pull request, the one reading that lifts a review refusal rather than making one.
 */
import { headMatches, reviewVerdict } from "../review/review-verdict.ts";

/**
 * One side of a review at one head: the GitHub review state, and the org session the verdict's own opener line names. `by` is `null` when the opener named nobody, never defaulted to a name.
 */
type ReviewSide = { state: string, by: string | null };

/**
 * Contradictory verdicts at one head, which lift the refusal rather than make one.
 */
export type ReviewDispute = { head: string, approved: ReviewSide, refused: ReviewSide };

/**
 * GitHub's two deciding review states. The split in `disputeAtHead` names these two rather than excluding the others, so a review state GitHub adds later is not read as a side of a disagreement.
 */
const APPROVED = "APPROVED";
export const CHANGES_REQUESTED = "CHANGES_REQUESTED";

/**
 * The contradictory verdicts at the pull request's current head, or `null`. Verdicts are read from `reviews`, not `latestReviews`, and from the review body, not `author.login`, because org sessions share one GitHub identity and `latestReviews` keeps only one review per account; the reviewer's name is the verdict's own `, by <name>:` opener, which `reviewVerdict` parses.
 * An unattributed side is dropped before the pairing, because one named verdict against an unattributed one would read as two reviewers when it may be the same one writing twice. An unattributed pair is not a dispute for the same reason, and a reversal is an ordinary unanswered refusal.
 * Each name counts only at its latest verdict, because a superseded verdict paired with another reviewer's refusal would wave the claim through as a dispute that had already resolved itself.
 * Order comes from `submittedAt`, with the array as the fallback, so "latest" is a claim about time rather than array position. A `COMMENTED` or `DISMISSED` review supersedes nothing, because only verdicts are collapsed.
 *
 * @param pr the pull request, with its head and its reviews
 * @param pr.headRefOid the head commit the reviews are compared with
 * @param pr.reviews the reviews on the pull request
 */
export function disputeAtHead(pr: {
        headRefOid?: string;
        reviews?: {
            state?: string; body?: string; submittedAt?: string;
            commit?: { oid?: string; };
        }[];
    }): ReviewDispute | null {
  const head = pr.headRefOid ?? "";
  const pairs = disputePairs(namedSidesAtHead(pr, head));
  return pairs.length === 0 ? null : { head, ...pairs[0] };
}

function namedSidesAtHead(pr: Parameters<typeof disputeAtHead>[0], head: string): ReviewSide[] {
  return oldestFirst((pr.reviews ?? [])
    .filter((review) => headMatches(review.commit?.oid ?? null, head)))
    .map((review) => ({ state: (review.state as string),
      by: reviewVerdict(review.body ?? "").author }))
    .filter((side) => side.by !== null)
    .filter((side) => side.state === APPROVED || side.state === CHANGES_REQUESTED);
}

function disputePairs(named: ReviewSide[]): { approved: ReviewSide; refused: ReviewSide; }[] {
  const current = [...new Map(named.map((side) => [side.by, side])).values()];
  const approvals = current.filter((side) => side.state === APPROVED);
  const refusals = current.filter((side) => side.state === CHANGES_REQUESTED);
  return approvals.flatMap((approved) => refusals
    .filter((refused) => refused.by !== approved.by)
    .map((refused) => ({ approved, refused })));
}

/**
 * Reviews oldest first: by `submittedAt` when every one carries it, otherwise exactly as given, because re-sorting by an absent stamp would silently reorder them.
 *
 * @param reviews the reviews, in the order given
 */
function oldestFirst<T extends { submittedAt?: string }>(reviews: T[]): T[] {
  if (!reviews.every((review) => typeof review.submittedAt === "string" && review.submittedAt !== "")) {
    return reviews;
  }
  return [...reviews].sort((a, b) => String(a.submittedAt).localeCompare(String(b.submittedAt)));
}
