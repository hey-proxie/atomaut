/**
 * Counts the commits an author or a session pushed after the latest refusal, which is how a refusal learns that somebody answered it.
 */
import { CHANGES_REQUESTED } from "./review-dispute-reading.ts";

/** A commit the sweep or a `git pull` writes rather than an author: GitHub's own default merge headlines. */
const MERGE_HEADLINE = /^Merge (?:branch|pull request|remote-tracking branch)\b/;

/**
 * The co-author a session's commit carries: the trailer GitHub resolves to the login `claude`. It is a second identity, because an agent's commit is not attributed to the pull request's author login, so matching that login alone would refuse a session's own answer.
 */
const SESSION_CO_AUTHOR_LOGIN = "claude";

export type PrCommit = { messageHeadline?: string, committedDate?: string, authors?: { login?: string }[] };

/**
 * How many commits the author has pushed since the latest refusal, with merges and other identities not counted.
 * Merge commits are excluded, because the freshness sweep moves the head with zero author work, so counting them would reopen what the refusal clause closed. `gh pr list` has no parent list, so a merge is recognised by its headline; an author's own conflict merge is excluded too, which errs toward refusing.
 * A non-merge commit by somebody else does not count, which `isAnswererCommit` checks.
 * Every unreadable input counts zero, because a refusal or commit that cannot be placed on the timeline or attributed proves no answer. Ties are not answers, and `gh` returns at most the first hundred commits, so a longer pull request can under-count toward refusing.
 *
 * @param pr the pull request's author, reviews and commits
 * @param pr.author its author
 * @param pr.author.login the author's login, which is one of the two identities an answer carries
 * @param pr.reviews its reviews, with their states and times
 * @param pr.commits its commits
 */
export function authorCommitsSinceRefusal(pr: {
        author?: { login?: string; };
        reviews?: { state?: string; submittedAt?: string; }[];
        commits?: PrCommit[];
    }): number {
  const refusedAt = latestRefusalTime(pr);
  if (refusedAt === Number.NEGATIVE_INFINITY) return 0;
  return (pr.commits ?? []).filter((commit) => !MERGE_HEADLINE.test(commit.messageHeadline ?? "")
    && Date.parse(commit.committedDate ?? "") > refusedAt
    && isAnswererCommit(commit, pr.author?.login)).length;
}

function latestRefusalTime(pr: Parameters<typeof authorCommitsSinceRefusal>[0]): number {
  return (pr.reviews ?? [])
    .filter((review) => review.state === CHANGES_REQUESTED)
    .map((review) => Date.parse(review.submittedAt ?? ""))
    .filter((time) => !Number.isNaN(time))
    .reduce((latest, time) => Math.max(latest, time), Number.NEGATIVE_INFINITY);
}

/**
 * Whether a commit is the answerer's: it carries the pull request's author login or the session co-author login. A commit with no readable `authors` proves nothing, which is the safe direction: it reads as not an answer.
 *
 * @param commit the commit, with its authors
 * @param prAuthor the pull request's author login, if known
 */
function isAnswererCommit(commit: PrCommit, prAuthor: string | undefined): boolean {
  return (commit.authors ?? []).some((author) => author.login !== undefined
    && (author.login === SESSION_CO_AUTHOR_LOGIN || author.login === prAuthor));
}
