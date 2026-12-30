import type { CommentReview, ReviewCommentMatcher } from "../../../../src/plugins/contracts/review-comments.types.ts";
import { presentFields } from "../../present-fields.ts";
import { time } from "../pull-check-reading.ts";
import type { CommentEntryNode } from "../pull-node.types.ts";
import type { PullNode } from "../pull-snapshot.types.ts";
import type { CommentReviewFeedback, ForcePush } from "./comment-review.types.ts";
import { latestOf } from "./newest.ts";

/**
 * A bot's login as GraphQL gives it (`ci-bot`) and as REST and the web give it (`ci-bot[bot]`): one account either way.
 * @param login the login as it was given
 */
const accountOf = (login: string): string => login.replace(/\[bot\]$/, "");

/**
 * The review comment at the head (contract 4.2): the newest conversation comment by an account a matcher names whose body, trimmed, starts with that matcher's text, posted or LAST EDITED after the head arrived. A CI review
 * often posts a placeholder and edits it in place when it finishes, so the later of the two times is the comment's. Left out when no matcher is given, when the answer does not say when the head arrived, or when none is there.
 * @param pr the pull request's node as the query answers it
 * @param matchers the matchers that name a review comment
 */
export function commentReviewFeedback(pr: PullNode, matchers: readonly ReviewCommentMatcher[]): CommentReviewFeedback {
  const head = typeof pr.headRefOid === "string" ? pr.headRefOid : null;
  if (head === null || matchers.length === 0) return {};
  const arrived = headArrivedAt(pr, head);
  if (arrived === null) return {};
  const newest = newestReviewOf(pr, matchers, arrived);
  return newest === null ? {} : { commentReviewAtHead: newest };
}

/**
 * The newest review comment at the head among the conversation comments of `pr`, or null when none is.
 * @param pr the pull request's node as the query answers it
 * @param matchers the matchers that name a review comment
 * @param arrived the time the head arrived, in milliseconds
 */
function newestReviewOf(pr: PullNode, matchers: readonly ReviewCommentMatcher[], arrived: number): CommentReview | null {
  const reviews = (pr.comments?.nodes ?? []).flatMap((comment): CommentReview[] => {
    const review = reviewAfter(comment, arrived);
    return review !== null && isReviewComment(review.author, comment.body as string, matchers) ? [review] : [];
  });
  let newest: CommentReview | null = null;
  for (const review of reviews) if (newest === null || review.at > newest.at) newest = review;
  return newest;
}

/**
 * Whether a comment `login` wrote with the body `body` is one a matcher names: its author, a bot's `[bot]` ending aside, and the start of its body once trimmed.
 * @param login the comment's author's login
 * @param body the comment's body
 * @param matchers the matchers that name a review comment
 */
function isReviewComment(login: string, body: string, matchers: readonly ReviewCommentMatcher[]): boolean {
  const account = accountOf(login);
  const text = body.trim();
  return matchers.some(({ author, startsWith }) => account === accountOf(author) && text.startsWith(startsWith));
}

/**
 * When the head arrived on the branch, or null when the answer does not say (contract 4.2). GitHub's GraphQL gives no time for an ordinary push (`pushedDate` is deprecated and answers null), so this is the later of
 * the head commit's own time (`committedDate`), which no push can precede, and the time of a force-push that left the branch at the head, which is when a rebased or an older commit arrived. The commit is the last
 * of the commits connection, which can lag the branch for a few seconds after a push, so its time counts only when it is the head.
 * @param pr the pull request's node as the query answers it
 * @param head the head commit's id
 */
export function headArrivedAt(pr: PullNode, head: string): number | null {
  const commit = pr.commits?.nodes?.at(-1)?.commit;
  const committed = commit?.oid === head ? time(commit.committedDate ?? null) : null;
  const nodes: readonly (ForcePush | null)[] = Array.isArray(pr.timelineItems?.nodes) ? pr.timelineItems.nodes.map((node: unknown) => presentFields<ForcePush | null>(node)) : [];
  const forcePushes = nodes.flatMap((node) => (node?.__typename === "HeadRefForcePushedEvent" && node.afterCommit?.oid === head ? [time(node.createdAt ?? null)] : []));
  return latestOf([committed, ...forcePushes]);
}

/**
 * A conversation comment as a review, when it has an author and a body and was posted or last edited after `arrived`; null otherwise. PURE.
 * @param comment the conversation comment
 * @param arrived the time the head arrived, in milliseconds
 */
function reviewAfter(comment: CommentEntryNode, arrived: number): CommentReview | null {
  const login = comment.author?.login;
  const at = latestOf([time(comment.createdAt ?? null), time(comment.lastEditedAt ?? null)]);
  const isReadable = typeof login === "string" && typeof comment.body === "string";
  if (!isReadable || at === null || at <= arrived) return null;
  return { author: login, at, url: typeof comment.url === "string" ? comment.url : "" };
}
