// @ts-check
import type { Verdict } from "../../review/review-verdict.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { BOARD_HOLD_NOTICE } from "../pull-reading/board-notices.ts";
import type { PlannerDecision, Standoff } from "../queue/review/queue-standoff.types.ts";

/**
 * How a comment that records a refused re-review starts. The gate (`review-verdict.ts`) reads a comment as a verdict only when it opens `Review of` or `Re-read of`, so this one is read as none. The board posts it from its own account, whose replies start a re-review, so {@link isRereviewComment} leaves them out.
 */
export const REREVIEW_OPENER = "rereview:";

/**
 * Whether a reply is the board's own record of a refused re-review, which answers nothing and starts no re-review.
 * @param text the reply's text
 */
export const isRereviewComment = (text: string): boolean => text.trimStart().toLowerCase().startsWith(REREVIEW_OPENER);

/**
 * Whether a reply is one the board posted by itself, its record of a refused re-review or why it holds the pull request (HEY-679). Such a comment comes from the account whose replies count as the worker's, and answers nothing.
 * @param text the reply's text
 */
export const isBoardsOwnComment = (text: string): boolean => isRereviewComment(text) || text.trimStart().startsWith(BOARD_HOLD_NOTICE);

const quoted = (text: string): string => text.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n");

/** The words that open the record of a refused re-review, by its verdict. */
const REREVIEW_WORDS: Readonly<Record<Verdict, string>> = { "not-convinced": "still not convinced", convinced: "convinced, but the verdict door refused it", "needs-decision": "needs a decision" };

/**
 * The comment recorded on the pull request for a re-review the verdict door refused at `head`, over a block at `blockAt` when that is another commit (HEY-250): the word first, then the re-reviewer's verdict and reasons as it wrote them.
 * @param standoff the stand-off the re-review belongs to
 * @param standoff.head the head the re-review was asked at
 * @param standoff.blockAt the commit the block stands at when it is another than the head, or undefined
 * @param verdict the re-reviewer's verdict
 * @param reasons the re-reviewer's reasons, as it wrote them
 */
export function rereviewComment({ head, blockAt }: Pick<Standoff, "head" | "blockAt">, verdict: Verdict, reasons: string): string {
  const stands = blockAt === undefined ? "the standing review stays as it is" : `the block stays at \`${blockAt.slice(0, 8)}\`: the head was rebased with the same patch`;
  return `${REREVIEW_OPENER} ${REREVIEW_WORDS[verdict]} at \`${head.slice(0, 8)}\`\n\nThe re-review of this head ended, and the verdict door refused a second review at an equal patch, so ${stands}. `
    + `The re-reviewer's verdict and reasons, as it wrote them:\n\n${quoted(reasons)}`;
}

/**
 * What the deciding agent's round is told: the account, and that the dispute is its to settle.
 * @param standoff the stand-off the round is for
 */
export const standoffPlannerFeedback = (standoff: Standoff): string => (standoff.contested === true
  ? `${accountFor(standoff)}\n\nThe worker kept its code and answered the review: either it disputes a decision of the plan or the ticket, which you may change when a person did not make it, or it says the review is wrong. Check the facts yourself, then amend, uphold or override.`
  : (standoff.decisions === null
  ? `${accountFor(standoff)}\n\nThe worker's reply disputes a decision of the plan or the ticket, which you may change when a person did not make it.`
  : `${accountFor(standoff)}\n\nThe ticket's Decisions bind the reviewer and the plan, and a person made them: you cannot change one. Decide whether the re-reviewer's reasons deny or contradict the changed Decision. If they do, uphold it and quote the Decision in your reason, so the worker answers the pull request with it.`));

/** The account of the stand-off `standoff`: for one the board opened for a stale block the worker answered with a reply and no push (A11-553) there is no re-review, so it is the block and the reply. */
function accountFor(standoff: Standoff): string {
  if (standoff.contested !== true) return accountOf(standoff);
  const { url, head, review, reply } = standoff;
  return [
    `The reviewer blocked ${url} at \`${head.slice(0, 8)}\`, the board asked the worker to answer the block, and the worker replied and pushed nothing: the head has not changed.`,
    review === null ? "The review it answered: read it on the pull request." : `The review it answered:\n\n${quoted(review)}`,
    reply === null ? "The worker's reply: none was read; read the conversation on the pull request." : `The worker's reply:\n\n${quoted(reply)}`,
  ].join("\n\n");
}

/**
 * The text a stand-off's round carries in common: the review the worker answered, what it replied, and the re-review that stayed not convinced, worded for a block at `blockAt` when the head was rebased (HEY-250).
 * @param standoff the stand-off the round is about
 * @param standoff.url the pull request
 * @param standoff.head the head the re-review read
 * @param standoff.blockAt the commit a block stands at when the head was rebased, or undefined
 * @param standoff.review the review the worker answered, or null when it was not read
 * @param standoff.reply the worker's reply, or null when none was read
 * @param standoff.reasons the re-reviewer's reasons, as it wrote them
 * @param standoff.decisions the ticket's Decisions as they changed before the re-review, or null when they did not change
 */
function accountOf({ url, head, blockAt, review, reply, reasons, decisions }: Standoff): string {
  return [
    blockAt === undefined
      ? `The reviewer re-reviewed ${url} at \`${head.slice(0, 8)}\` after the worker answered its block with no commit, and is still not convinced. The head has not changed, so the verdict door did not post a second review: it recorded the result.`
      : `The reviewer blocked ${url} at \`${blockAt.slice(0, 8)}\`, and the head was rebased to \`${head.slice(0, 8)}\` with the same patch. The reviewer read that head and is still not convinced. The patch has not changed, so the verdict door did not post a second review: the block stands at \`${blockAt.slice(0, 8)}\`, and the door recorded the result.`,
    review === null ? "The review it answered: read it on the pull request." : `The review it answered:\n\n${quoted(review)}`,
    reply === null ? "The worker's reply: none was read; read the conversation on the pull request." : `The worker's reply:\n\n${quoted(reply)}`,
    `The re-review, as the re-reviewer wrote it:\n\n${quoted(reasons)}`,
    ...(decisions === null ? [] : [`The ticket's Decisions changed before this re-review, which had them in its prompt, and it still stayed not convinced. The changed Decision, as the ticket words it:\n\n${quoted(decisions)}`]),
  ].join("\n\n");
}

/** What the deciding agent's `decided` decision is told to the worker as: the words after "it". */
const decidedWords = (decided: PlannerDecision): string => (decided.decision === "upheld" ? "upheld the decision and the review's reasons" : (decided.decision === "amended" ? "amended the decision" : "overrode the review's block"));

/**
 * What the worker's round is told: the account, what the deciding agent decided when it did, and what it must do.
 * @param standoff the stand-off the round is for
 */
export function standoffWorkerFeedback(standoff: Standoff): string {
  const planner = standoff.planner === undefined ? ""
    : `\n\nThe deciding agent decided this stand-off: it ${decidedWords(standoff.planner)}. Its reason:\n\n${quoted(standoff.planner.reason)}`;
  const [mustChange, noAnswer] = standoff.blockAt === undefined ? ["this head changes", ""] : ["the patch changes", REBASE_IS_NO_ANSWER];
  return `${accountFor(standoff)}${planner}\n\nYou must meet the ${standoff.contested === true ? "review's" : "re-reviewer's"} reasons: change the code, or the measurement or the evidence they name, so that ${mustChange}. A second reply with no change at this head is refused by the Stop hook `
    + `unless you stop with a \`needs-human\` outcome that names an item of the escalation list.${noAnswer}`;
}

/** What the worker is told of a block at an earlier commit (HEY-250), since the Stop hook takes a new head for a change and the verdict door does not. */
const REBASE_IS_NO_ANSWER = " Another rebase, or a merge of the base, is no answer: the verdict door refuses a second review of the same patch.";

/** The longest the reason of a decision the board writes into the ticket is, in characters. */
const DECISION_REASON_CHARS = 1500;

/** What each decision did, in the words the ticket's Decision gives after "the deciding agent". */
const DONE_BY: Readonly<Record<PlannerDecision["decision"], string>> = {
  amended: "amended the plan's disputed decision; the reviewer re-reviews bound by the amended plan",
  upheld: "upheld the disputed decision and the review's reasons; the worker answers the review",
  overridden: "overrode the review's block as a reviewer defect; the reviewer re-reviews bound by this Decision",
};

/** Whether the Decisions line `text` is the deciding agent's decision to uphold, or its heading (A11-553): it asks nothing new of the reviewer, whose block stands and which the worker answers, so no re-review is summoned by it. PURE. */
export const isAskingNothingOfReviewer = (text: string): boolean => text.includes(`the deciding agent ${DONE_BY.upheld}`) || /^#{1,6}\s+Decisions \(the deciding agent, [^)]*\)\s*$/.test(text.trim());

/** The `reason` as the ticket keeps it: trimmed, and cut at {@link DECISION_REASON_CHARS} characters. */
const keptReason = (reason: string): string => (reason.trim().length > DECISION_REASON_CHARS ? `${reason.trim().slice(0, DECISION_REASON_CHARS - 1).trimEnd()}…` : reason.trim());

/**
 * The Decision the board writes into the ticket's Decisions for the stand-off `standoff` the deciding agent settled with `decided` (A11-553): the pull request and its head, what was decided, and the agent's reason, which holds the evidence it checked. The heading it stands under
 * is `the deciding agent`, so a reader sees who decided. PURE.
 */
export function standoffDecisionText(standoff: Pick<Standoff, "url" | "head">, decided: PlannerDecision): string {
  const { url, head } = standoff;
  return `For ${pullLabel(url)} at \`${head.slice(0, 8)}\` (${url}), the deciding agent ${DONE_BY[decided.decision]}. Reason and evidence: ${keptReason(decided.reason)}`;
}
