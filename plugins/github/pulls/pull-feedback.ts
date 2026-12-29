import type { PullFeedback } from "../../../src/plugins/contracts/code-host.ts";
import type { PullAddressParts } from "../index.types.ts";
import type { FlowRequiresReading, PullFeedbackAsk } from "./pull-feedback.types.ts";
import { changedFiles } from "./pull-feedback/changed-files.ts";
import { commentReviewFeedback } from "./pull-feedback/comment-review.ts";
import { feedbackOf } from "./pull-feedback/feedback-of.ts";
import { pullOf } from "./pull-feedback/pull-address.ts";
import type { FeedbackAsk } from "./pull-feedback/reading.types.ts";
import type { PullSnapshots } from "./pull-snapshot.types.ts";
import { flowGateOf } from "./pull-snapshot/flow-gate.ts";
import { rollupOf } from "./pull-snapshot/required-checks.ts";

/**
 * The feedback on one pull request, read from its repository's snapshot. `pull-feedback/` holds each thing that is read off the pull request: its address, its changed files, its reviews and verdicts, its review comment, the queue's removals, and the account `gh` acts as.
 */

/**
 * THE FEEDBACK ON THE PULL REQUEST AT `url`, leaving out what `self` wrote and what `alsoIgnore` wrote, or null for "could not ask": an address that is not a GitHub pull
 * request, a repository `snapshots` cannot read, and an answer without the pull request. Null is never "no feedback". The pull request is the repository's snapshot's, shared with every other reader.
 * @param url the pull request's web address
 * @param self the account whose own feedback is left out
 * @param options the snapshots, the policy and the further accounts and matchers, each named below
 * @param options.snapshots the snapshots of the repositories the pull request is read from
 * @param options.policy the core policy that decides which checks are red and which are settled
 * @param options.alsoIgnore further accounts whose feedback is left out
 * @param options.reviewComments the matchers that name a review comment at the head
 */
export async function readPullFeedback(url: string, self: string, { snapshots, policy, alsoIgnore = [], reviewComments = [] }: PullFeedbackAsk):
  Promise<PullFeedback | null> {
  const pull = pullOf(url);
  if (pull === null) return null;
  return feedbackOrNull(pull, snapshots, { self, policy, alsoIgnore, reviewComments });
}

/** The feedback on `pull` from `snapshots` as `ask` says, or null when the read fails or the answer is of an unexpected shape. */
async function feedbackOrNull(pull: PullAddressParts, snapshots: PullSnapshots, ask: FeedbackAsk): Promise<PullFeedback | null> {
  try {
    return await feedbackFromSnapshot(pull, snapshots, ask);
  } catch {
    return null;
  }
}

/** The feedback on `pull` from `snapshots` as `ask` says, or null when the snapshot has no such pull request. THROWS for a read that fails or an answer of an unexpected shape. */
async function feedbackFromSnapshot(pull: PullAddressParts, snapshots: PullSnapshots, ask: FeedbackAsk): Promise<PullFeedback | null> {
  const repository = `${pull.owner}/${pull.repo}`;
  const read = await snapshots.pull(repository, pull.number);
  const pr = read?.node;
  if (read === null || pr === undefined || typeof pr.state !== "string") return null;
  const files = await changedFiles(pull, pr.files, snapshots);
  const flowRequires = await flowRequiresOf({ snapshots, repository, pr, flow: read.flow });
  return { ...feedbackOf(pr, ask, flowRequires), ...commentReviewFeedback(pr, ask.reviewComments), files: files.paths, filesComplete: files.complete };
}

/**
 * The checks the repository's flow requires where GitHub names none: `gate` in a merge-bot repository, the pull request that adds the bot included, else none. A rollup of more than one page is not read in full, so `gate` could be on a page not read and
 * every check past it would stop counting: it is read as one without the flow, which counts the checks seen, as `reviews/reviews.ts` does. Where GitHub names a required check the flow is not asked at all: the required checks decide, and the head's file is not read.
 * @param reading what is read: the snapshots, the repository, the pull request's node and the repository's flow
 */
async function flowRequiresOf(reading: FlowRequiresReading): Promise<string[]> {
  const { snapshots, repository, pr, flow } = reading;
  const { checks, cut } = rollupOf(pr);
  return cut || checks.some((check) => check?.isRequired === true) ? [] : await flowGateOf(snapshots, repository, { node: pr, flow });
}
