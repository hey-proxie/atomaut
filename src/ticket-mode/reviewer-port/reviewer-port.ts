// @ts-check
/**
 * module: the tickets' reviewer, what stays in core -- the gate the reviewer plugin drives, the pool's memory of its reviewers, and how a reviewer's reviews are read
 *
 * THE ATOMIC REVIEWER IS A PLUGIN (`plugins/atomic-reviewer`, A11-161). Its port -- `start` a reviewer for one pull request at one head, `live`, `close`, `retire` and the rest, which
 * start the gate's codex reviewer in the tickets' herdr session -- moved there with its seats, claims and verdict files. What stays here is what the org's own reviewer shares with it and the
 * pool needs whichever reviewer runs: THE GATE (`reviewer-gate/`, `review-trust.ts`, `project-config.ts`, the door path and `host-config.ts`), loaded once (`gate-modules.ts`) and handed to the
 * plugin through `deps.reviewing` (`src/plugins/handed-to-plugins/reviewing-helpers.ts`); the pool's own memory of its reviewers (`readReviewerMemory`, `writeReviewerMemory`, in `reviewer-port/reviewer-memory-file.ts`); and the readers of a reviewer's
 * reviews, which the pool and the board's lines use. The reviewer posts as the reviewer App the host declares (`a11ign-reviewer` when it declares none), and its verdict is what the pool reads back to decide whether the worker goes round again.
 * The repositories the host's clones are checkouts of are in `reviewer-port/clone-repositories.ts`.
 */

import type { Review } from "../../plugins/contracts/code-host/review.types.ts";
import { reviewVerdict as verdictOfBody } from "../../review/review-verdict.ts";
import type { Verdict } from "../../review/review-verdict.types.ts";
import type { ReviewWord } from "../board-view/pull-reviews/pull-review-state.types.ts";
import type { ReviewerApp } from "../reviewer-gate/reviewer-environment.types.ts";
import { held, reviewerGate,settleGate } from "./gate-modules.ts";
import type { HeadWord, ReviewerAccount, ReviewKeep, ReviewWordEntry,WorkersAccount } from "./reviewer-port.types.ts";

/**
 * THE PORT IS THE REVIEWER CONTRACT'S (`src/plugins/contracts/reviewer.types.ts`, A11-158); its types are re-exported here, so no caller changes.
 */
export type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
export type { CloseAnswer, PromptAnswer, RepostAnswer, RetireAnswer, ReviewerPort, ReviewerRef, ReviewerSettled } from "../../plugins/contracts/reviewer.types.ts";
export { noReviewerMemory, readReviewerMemory, reviewerMemoryPath, splitHeadKey, startOfLook, writeReviewerMemory } from "./reviewer-memory-file.ts";

/**
 * Loads the gate's modules. Importing them names the declaration the org's `primary` makes, so a host with no `primary` cannot load them, and the
 * refusal is KEPT rather than thrown: `reviewerRefusal` says it. Nothing loads them at import, so a machine that starts no reviewer never does. The
 * instance calls this when a reviewer plugin is active or reviews are required (`server.ts`), before it makes its pool; the reviewer plugin's `load()` calls it too.
 *
 * The host file's module is read only once the gate's own modules have loaded: it is one of them (`reviewer-environment` imports it), so
 * it is already loaded then, and a host with no `primary` keeps the refusal the declaration names, not this one.
 */
export async function loadReviewerGate(): Promise<void> {
  if (held.gate !== null) return;
  held.gate = await settleGate();
  if (!held.gate.ok) return;
  takeReviewerApp(held.gate.modules.wake.reviewerAppOf());
  takeWorkersLogin(held.gate.modules.trust.workersAppLogin());
}

/** Why the gate does not load on this host, or null when it does. A machine that asks for reviewers starts none while this is set. Needs `loadReviewerGate` first. */
export function reviewerRefusal(): string | null {
  if (held.gate === null) throw new Error("the gate is not loaded: loadReviewerGate runs before a pool with reviewers is made");
  if (held.gate.ok) return null;
  const { refusal } = held.gate;
  return Error.isError(refusal) ? refusal.message.split("\n", 1)[0] : String(refusal);
}

/** The account the gate's reviewer posts as on a host that declares no reviewer App. */
export const REVIEWER_LOGIN = "a11ign-reviewer";

/** The account of this host's reviewer, as {@link takeReviewerApp} last took it. */
const reviewerAccount: ReviewerAccount = { login: REVIEWER_LOGIN };

/**
 * Takes the reviewer's account from the App the host declares (HEY-100): its slug, else {@link REVIEWER_LOGIN}. `loadReviewerGate` takes the host's own; a test takes another.
 *
 * @param declared what the host declares of the reviewer's App
 */
export function takeReviewerApp(declared: ReviewerApp): void {
  reviewerAccount.login = ("app" in declared ? declared.app?.slug : undefined) ?? REVIEWER_LOGIN;
}

/** The account the workers' App writes as on this host, as {@link takeWorkersLogin} last took it: null on a host whose workers are user accounts. */
const workersAccount: WorkersAccount = { login: null };

/**
 * Takes the workers' account from the App the host declares (HEY-245). The board runs as the scheduler's account, so a reply a worker wrote as its own App is not the board's, and `replyAuthorsOf` has to name it.
 *
 * @param login `<slug>[bot]`, or null when the host declares no workers App
 */
export function takeWorkersLogin(login: string | null): void {
  workersAccount.login = login;
}

/** The account the gate's reviewer posts as here. Its reviews are the reviewer's, never the feedback a worker answers. */
export const reviewerLogin = (): string => reviewerAccount.login;

/** The account name of `login`, under either spelling GitHub gives an App's: `<slug>[bot]` and `app/<slug>`. */
export const accountNameOf = (login: string): string => login.toLowerCase().replace(/^app\//, "").replace(/\[bot\]$/, "");

/** Whether `login` is the reviewer's account, however GitHub spells it. PURE but for the account taken. */
export const isReviewerAuthor = (login: string): boolean => accountNameOf(login) === accountNameOf(reviewerAccount.login);

/**
 * The accounts whose reply to a block counts as one (A11-156): the board's own account, which is the run's worker, and the logins the org declares for its people (`declaredIdentities` of
 * `review-trust.ts`, the same line that decides whether a pull request is the org's own), and the workers' App when the host declares one (HEY-245: the board's account is the scheduler's, not the worker's). The reviewer's own account never counts, and a bot the declaration names only by pattern does not: the
 * reply's text goes into a reviewer's prompt, and the org's repositories take comments from anyone. THROWS the gate's refusal when the gate does not load.
 *
 * @param ownLogin the board's own account, which is the run's worker
 */
export function replyAuthorsOf(ownLogin: string): string[] {
  const { exact } = reviewerGate().trust.declaredIdentities();
  return [...new Set([ownLogin, ...exact, ...(workersAccount.login === null ? [] : [workersAccount.login])])].filter((login) => !isReviewerAuthor(login));
}

/** Whether `login` is the account of the workers' App, however GitHub spells it: false on a host that declares none. PURE but for the account taken. */
export const isWorkersAuthor = (login: string): boolean => workersAccount.login !== null && accountNameOf(login) === accountNameOf(workersAccount.login);

/**
 * The newest review the reviewer posted on `head`, whatever its state, or undefined when it has posted none there.
 *
 * @param reviews the pull request's reviews
 * @param head the commit the review is on
 */
export const newestReviewOn = (reviews: readonly Review[], head: string): Review | undefined =>
  reviews.filter((r) => isReviewerAuthor(r.author) && r.commit === head).toSorted((a, b) => b.at - a.at)[0];

/**
 * The reviewer's verdict on `head`: the newest review it posted on that commit, `convinced` for an approval and `not-convinced` for requested
 * changes, or `needs-decision` while {@link decisionVerdict} stands; null while it has not posted one. A review on an earlier head says nothing about this one.
 *
 * @param reviews the pull request's reviews
 */
export function reviewVerdict(reviews: readonly Review[], head: string): Verdict | null {
  if (decisionVerdict(reviews, head) !== null) return "needs-decision";
  const newest = newestReviewOn(reviews, head);
  if (newest === undefined) return null;
  return newest.state === "APPROVED" ? "convinced" : (newest.state === "CHANGES_REQUESTED" ? "not-convinced" : null);
}

/**
 * The reviewer's standing `needs a decision` verdict on `head` among `reviews` (HEY-82): its newest such review there, else null. An approval or requested changes posted after it take its place; any other comment does not. PURE.
 */
export function decisionVerdict(reviews: readonly Review[], head: string): Review | null {
  const ruling = reviews.filter((r) => r.commit === head && isReviewerAuthor(r.author) && (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED" || isAskingForDecision(r))).toSorted((a, b) => b.at - a.at)[0];
  return ruling !== undefined && isAskingForDecision(ruling) ? ruling : null;
}

/** Whether `review` is the reviewer's `needs a decision` verdict (HEY-82): GitHub has no fourth review event, so the door posts it as a comment and only its opening line tells it from another. PURE. */
const isAskingForDecision = (review: Review): boolean => isReviewerAuthor(review.author) && review.state === "COMMENTED" && verdictOfBody(review.body ?? "").verdict === "needs-decision";

/** The review of the reviewer's on `head`, among `reviews`, that something new with no commit may answer: its block ({@link standingBlock}), or its `needs a decision` ({@link decisionVerdict}), else null. PURE. */
export const answerableReview = (reviews: readonly Review[], head: string): Review | null => standingBlock(reviews, head) ?? decisionVerdict(reviews, head);

/**
 * The reviewer's block on `head`: its newest review there when that review asked for changes, else null (A11-156). A reply to a review that is not the newest answers nothing, so only the
 * newest counts, and only when it is a block: a head the reviewer approved has no block to answer.
 *
 * @param reviews the pull request's reviews
 */
export function standingBlock(reviews: readonly Review[], head: string): Review | null {
  const newest = newestReviewOn(reviews, head);
  return newest?.state === "CHANGES_REQUESTED" ? newest : null;
}

/**
 * The reviewer's block at an earlier commit than `head`, which has no review of its own posted (HEY-250): its newest of `reviews` that is not a comment, when that one asked for changes. A head rebased with an equal patch keeps the block there, since the
 * verdict door refuses a second review of the same patch. Null once a review is posted at `head`, or when the newest one is an approval or a dismissal. PURE.
 */
export function earlierBlock(reviews: readonly Review[], head: string): Review | null {
  if (isReviewPostedAt(reviews, head)) return null;
  const newest = reviews.filter((r) => isReviewerAuthor(r.author) && r.state !== "COMMENTED").toSorted((a, b) => b.at - a.at)[0];
  return newest?.state === "CHANGES_REQUESTED" ? newest : null;
}

/** Whether the reviewer has posted, among `reviews`, one on `head` at `since` (epoch ms) or after, in any state {@link isReviewPostedAt} counts: what a re-review, whose head carries the review it answers, is judged by (HEY-145). PURE. */
export const isReviewPostedSince = (reviews: readonly Review[], head: string, since: number): boolean => isReviewPostedAt(reviews.filter((review) => review.at >= since), head);

/**
 * Whether the reviewer has a review on `head` that was posted, in any state the door posts, including one a person dismissed (A11-83). A dismissed
 * review is one the reviewer posted: re-posting its verdict would undo the dismissal, so the verdict is not unposted. A review on an earlier head says
 * nothing about this one.
 *
 * @param reviews the pull request's reviews
 */
export function isReviewPostedAt(reviews: readonly Review[], head: string): boolean {
  return reviews.some((r) => isReviewerAuthor(r.author) && r.commit === head && (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED" || r.state === "DISMISSED" || isAskingForDecision(r)));
}

/** Whether a re-review of the head may yet answer `verdict`: a block, or a `needs a decision` (HEY-82). An approval ends it. PURE. */
export const canBeAnswered = (verdict: Verdict | null): boolean => verdict === "not-convinced" || verdict === "needs-decision";

/** The words a reviewer's review states read as on the board (A11-119). A review in any other state is no verdict. */
const REVIEW_WORDS: Readonly<Record<string, ReviewWord>> = { APPROVED: "approved", CHANGES_REQUESTED: "changes requested", DISMISSED: "dismissed" };

/**
 * The word of the reviewer's newest review on `head`, or null while it has posted none there (A11-119).
 *
 * @param reviews the pull request's reviews
 */
export function reviewWordAt(reviews: readonly Review[], head: string): ReviewWord | null {
  return reviewWordOf(reviews, (r) => r.commit === head)?.word ?? null;
}

/**
 * The newest review the reviewer posted that `keep` accepts, as its head and its word, or null when there is none.
 *
 * @param reviews the pull request's reviews
 * @param keep whether a review is one to take
 */
function reviewWordOf(reviews: readonly Review[], keep: ReviewKeep): HeadWord | null {
  const newest = reviews.filter((review) => isReviewerAuthor(review.author) && keep(review))
    .map((review) => ({ head: review.commit, word: wordOf(review), at: review.at }))
    .filter((entry): entry is ReviewWordEntry => entry.word !== null)
    .toSorted((a, b) => b.at - a.at)[0];
  return newest === undefined ? null : { head: newest.head, word: newest.word };
}

/** The word `review` reads as, or null for one that is no verdict. */
const wordOf = (review: Review): ReviewWord | null => (isAskingForDecision(review) ? "needs a decision" : REVIEW_WORDS[review.state] ?? null);

/**
 * The newest word of the reviewer's review on a head other than `head`, with that head, or null (A11-119).
 *
 * @param reviews the pull request's reviews
 */
export function earlierReviewWord(reviews: readonly Review[], head: string): HeadWord | null {
  return reviewWordOf(reviews, (r) => r.commit !== head);
}
