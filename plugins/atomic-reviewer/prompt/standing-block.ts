// @ts-check
import type { Review } from "../../../src/plugins/contracts/code-host/review.types.ts";
import type { ReviewerAuthorTest } from "./standing-block.types.ts";

/**
 * Whether a review, by its `body`, opens as one of the reviewer's verdicts, the door's own test of a review it could have posted (`**Review of #<n> at <sha>`). PURE.
 * @param review a review the pull request has
 * @param review.body the review's body
 */
const isOpeningVerdict = ({ body }: Review): boolean => body?.startsWith("**Review of #") === true;

/**
 * The commit of the newest block among `reviews` that the reviewer's own account posted (`isReviewerAuthor`) and that opens as a verdict, or undefined when there is none (HEY-146). After a rebase that keeps the patch the block that stands is at the head's earlier commit, and the door looks for the approval to name it by that commit, not by the head's. PURE.
 * @param reviews the pull request's reviews
 * @param isReviewerAuthor whether a login is the reviewer's own account
 */
export const standingBlockCommit = (reviews: readonly Review[], isReviewerAuthor: ReviewerAuthorTest): string | undefined => reviews.filter((review) => isReviewerAuthor(review.author) && review.state === "CHANGES_REQUESTED" && isOpeningVerdict(review)).toSorted((a, b) => b.at - a.at)[0]?.commit;
