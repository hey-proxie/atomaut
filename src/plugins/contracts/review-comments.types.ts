/** Types of review-comments. */

/** A comment that says a review was done (code host contract 4.2): its author's login, and the text its body starts with once trimmed. The host file's `tickets.reviewComments`. The board names a review a CI workflow posts as a conversation comment, and NEVER reads it as an approval. */
export type ReviewCommentMatcher = Readonly<{ author: string; startsWith: string }>;

/** The review comment `PullFeedback.commentReviewAtHead` names: who wrote it, when it was posted or last edited, whichever is later, and its address. */
export type CommentReview = Readonly<{ author: string; at: number; url: string }>;
