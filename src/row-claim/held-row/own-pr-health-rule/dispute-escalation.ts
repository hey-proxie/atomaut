/**
 * A review dispute, handed to `ceo` as a label and a comment on the held row.
 */

import { ANSWER_PREFIX } from "../../../holds/waiting-condition.ts";
import { gh } from "../../../merge-guard/lookups.ts";
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import type { ReviewDispute } from "../../index.types.ts";
import type { Disputed, LabelDependencies } from "./dispute-escalation.types.ts";
import type { LookupSeams } from "./held-row-facts.types.ts";
import type { RowFacts } from "./in-build.types.ts";
import type { PrReviewHealth } from "./review-health.types.ts";

/**
 * How much of a sha a message prints: eight, the length this repository's review convention writes, so a reader can match a refusal against its verdict.
 */
const HEAD_DISPLAY_CHARS = 8;

/**
 * A dispute is escalated as a label rather than a comment, because the org can act on what GitHub records and cannot act on what a session merely learns. The write sits beside the read, because the claim guard is the only thing looking at the dispute when it is found.
 * It is idempotent, because a claim may drive this twice: a row already awaiting `ceo` is left as it is. A failed write never fails the claim, because it is reported with the dispute in full so the label can be put on by hand. Removing the answer label is the act of answering, so the escalation needs no other memory of the dispute.
 *
 * @param row the held row whose open pull request carries the dispute
 * @param dependencies what writing the label takes
 * @param dependencies.run runs a `gh` command and returns what it printed
 * @param dependencies.log the log a failed write is reported to, on stderr
 * @param dependencies.repo the tracker the row lives in
 * @returns whether the label was written by this call
 */
export function escalateDisputeToCeo(row: RowFacts, { run = gh, log = (line) => process.stderr.write(`${line}\n`), repo: repository = REPO }: LookupSeams = {}): boolean {
  const review = row.openPrReview;
  const dispute = review?.dispute;
  if (!review || !dispute) return false;
  return didLabelDispute({ row, review, dispute }, { run, log, repo: repository });
}

/**
 * Puts `ceo`'s answer label on the disputed row unless it has it. Answers whether this call wrote it; a failed write goes to the log of `dependencies`.
 *
 * @param disputed the held row and its dispute
 * @param dependencies what writing the label takes
 */
function didLabelDispute(disputed: Disputed, dependencies: LabelDependencies): boolean {
  const label = `${ANSWER_PREFIX}ceo`;
  try {
    if (rows().hasRowLabel({ repo: dependencies.repo, number: disputed.row.number, label, run: dependencies.run })) return false;
    return didWriteDisputeLabel(disputed, label, dependencies);
  } catch (error) {
    dependencies.log(couldNotLabel(disputed, label, error as Error));
    return false;
  }
}

function didWriteDisputeLabel({ row, review, dispute }: Disputed, label: string, { run, log, repo }: LabelDependencies): true {
  rows().ensureLabelIn({ repo, name: label, run });
  rows().addLabelToRowIn({ repo, number: row.number, label, run });
  rows().commentOnIssue({ repo, issue: row.number, body: disputeComment(row.number, review, dispute), run });
  log(`row-claim: #${review.number} carries OPPOSITE verdicts at \`${dispute.head.slice(0, HEAD_DISPLAY_CHARS)}\` `
    + `(\`${dispute.approved.by}\` approved, \`${dispute.refused.by}\` asked for changes), so the claim `
    + `is NOT refused and #${row.number} now carries \`${label}\` (#2126).`);
  return true;
}

function couldNotLabel({ row, review, dispute }: Disputed, label: string, error: Error): string {
  return `row-claim: could not label #${row.number} \`${label}\` for the review dispute on #${review.number} `
    + `at \`${dispute.head.slice(0, HEAD_DISPLAY_CHARS)}\` (${error.message}). The claim still `
    + `proceeds; put \`${label}\` on #${row.number} by hand so ceo can see it.`;
}

/**
 * The dispute, written where `ceo` reads it: it names both verdicts and the head they share, because the next reader's first question is whether the guard is broken.
 *
 * @param issueNumber the row's issue number
 * @param review the pull request's review health
 * @param dispute the contradictory verdicts
 */
function disputeComment(issueNumber: number, review: PrReviewHealth, dispute: ReviewDispute): string {
  return `**Two reviewers reached OPPOSITE verdicts on #${review.number} at the same head \``
    + `${dispute.head.slice(0, HEAD_DISPLAY_CHARS)}\`.** \`${dispute.approved.by}\` approved it; \`${dispute.refused.by}\` `
    + `asked for changes.\n\nB2's review-health clause (#2126) therefore did NOT refuse this session a fresh `
    + `claim, and #${issueNumber} carries \`${ANSWER_PREFIX}ceo\` instead: the guard cannot tell which `
    + "verdict stands and the ruling is explicit that it must not try -- *\"a guard with no exit for a "
    + "dispute converts a review disagreement into a stalled engineer, which is worse than what this row "
    + "fixes.\"*\n\n`ceo` rules which verdict stands; **removing this label is the act of answering**.\n\n"
    + "*Written by `row-claim`, not by hand.*";
}
