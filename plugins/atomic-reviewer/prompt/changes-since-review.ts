// @ts-check
import type { ReviewBodyLine, ReviewerReply } from "../../../src/plugins/contracts/reviewer.types.ts";
import type { AnsweredSince, AnsweredSinceOptions, ChangedWordsOptions } from "./changes-since-review.types.ts";
import { cut, indented, REPLY_LIMIT } from "./quoted-text.ts";

/**
 * Its `standing` is spelled as the verdict door finds it (`names_review` in pr-review-verdict.sh), with the backtick before the commit: without that spelling the approval is refused.
 * @param given the facts of the review being answered
 * @param given.number the pull request's number
 * @param given.head the head commit reviewed
 * @param given.standingAt the commit the standing block is at, when it is not the head
 * @param given.body the description's changed lines, when it was edited
 * @param given.decided the ticket's Decisions lines that changed since the review
 * @param given.planChanged the plan's decision lines the planner amended since the review
 * @param given.replies the replies posted since the review
 */
export function answeredSince({ number, head, standingAt = head, body, decided, planChanged, replies }: AnsweredSinceOptions): AnsweredSince {
  const standing = `Review of #${number} at \`${standingAt.slice(0, 8)}\``;
  const isEdited = body !== undefined && body.length > 0;
  const isDecisionsChanged = decided !== undefined && decided.length > 0;
  const isPlanAmended = planChanged !== undefined && planChanged.length > 0;
  const answers = [...(isEdited ? ["the pull request's description has been edited"] : []), ...(isDecisionsChanged ? ["the ticket's Decisions have changed"] : []), ...(isPlanAmended ? ["the planner amended a decision of the plan"] : []), ...(replies.length > 0 ? ["a reply has been posted to it"] : [])];
  const [since, check] = answers.length === 0
    ? ["nothing new has been written since that review, and a person asked for the head to be read again. Read the ticket's Decisions below as they stand now", ": check whether your finding still holds"]
    : [`since that review ${answers.join(" and ")}, and the head is yours to read once more with the answer`, ", not only the answer: check that the answer settles your finding"];
  return { since, check, standing };
}

export function changedWords({ body, decided, planChanged, replies }: ChangedWordsOptions): string[] {
  return [
    ...(body !== undefined && body.length > 0 ? [`The description's lines that changed since your last review ("-" is a line it no longer has, "+" a line it now has):\n\n${bodyLines(body)}`] : []),
    ...(decided !== undefined && decided.length > 0 ? [`The ticket's Decisions changed since your review ("-" is a line it no longer has, "+" a line it now has):\n\n${bodyLines(decided)}`] : []),
    ...(planChanged !== undefined && planChanged.length > 0 ? [`The plan's decisions changed since your review, by the planner's amendment ("-" is a line it no longer has, "+" a line it now has). You are bound by the amended decision, as by any decision of the plan:\n\n${bodyLines(planChanged)}`] : []),
    ...(replies.length > 0 ? [`The replies posted since that review:\n\n${replies.map(replyLine).join("\n")}`] : []),
  ];
}

/**
 * One reply as the brief lists it: who wrote it, where it is, and what it says.
 * @param reply the reply as the brief lists it
 * @param reply.author who wrote it
 * @param reply.url where it is
 * @param reply.text what it says
 */
const replyLine = ({ author, url, text }: ReviewerReply): string => `- ${author} (${url}):\n${indented(cut(text, REPLY_LIMIT))}`;

/**
 * The changed lines of the description as the brief lists them: `-` for an old line that is gone, `+` for a new one, cut at the reply limit.
 * @param lines the changed lines, each as the brief gives it
 */
const bodyLines = (lines: readonly ReviewBodyLine[]): string => cut(lines.map(({ kind, text }) => `${kind === "added" ? "+" : "-"} ${text}`).join("\n"), REPLY_LIMIT);
