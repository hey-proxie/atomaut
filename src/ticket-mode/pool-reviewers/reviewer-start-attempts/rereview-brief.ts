// @ts-check
/** The brief of a re-review: what answered the review, and what changed of the ticket's Decisions. */
import type { ReviewBodyLine, ReviewBrief } from "../../../plugins/contracts/reviewer.types.ts";
import { withoutAutomaticAnswers } from "../../auto-answers/entry.ts";
import { diffLines } from "../../board-view/run-view/ticket-change.ts";
import { withoutBoardRecords } from "../../decisions/board-records.ts";
import { isLinksOnly } from "../../decisions/decisions-change.ts";
import { decisionsOf, hasDecisionsSection, unsupportedClaims } from "../../decisions/ticket-decisions.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import { isAskingNothingOfReviewer } from "../../round-limits/standoff-words.ts";
import type { Answers } from "../reviewer-start-attempts.types.ts";

/** The most replies a re-review's prompt quotes, the newest: the prompt is one argument of one herdr call, and a head with a long thread must still be asked. */
const MAX_REPLIES_QUOTED = 10;

/** The lines that differ between the text `before` and the text `after`, trimmed, with the blank lines left out. */
export const changedLines = (before: string, after: string): ReviewBodyLine[] =>
  diffLines(before.trim(), after.trim()).flatMap(({ kind, text }): ReviewBodyLine[] => (kind === "same" || text.trim() === "" ? [] : [{ kind, text }]));

/**
 * The brief of a re-review (A11-156, A11-235, A11-250): the ticket's brief, and what answered the review. A reply or a new description line that claims a person decided something is `unsupported` unless it links the
 * ticket, and a ticket that states no decisions supports none (`ticketUrl` null); what the person's session answered (`session`) is the board's own record, and is never one. Only the replies the brief quotes are checked, so a long thread cannot make the prompt too long to start. `askedDecision` says the review answered was the reviewer's `needs a decision` comment and no block (HEY-82).
 * `brief` is the ticket's, `held` the run that holds the pull request, and `replies`, `changed`, `decided` and `amended` what answered the review.
 */
export function rereviewBrief(brief: ReviewBrief, held: Entry | undefined, { replies, changed, decided, amended, session, askedDecision }: Answers): ReviewBrief {
  const ticketUrl = held !== undefined && hasDecisionsSection(withoutAutomaticAnswers(held.ticket.description)) ? held.ticket.url : null;
  const quoted = [...replies, ...session].slice(-MAX_REPLIES_QUOTED);
  const claimed = [...quoted.filter((reply) => !session.includes(reply)).map(({ text }) => text), ...changed.filter(({ kind }) => kind === "added").map(({ text }) => text)];
  const unsupported = unsupportedClaims(claimed, ticketUrl);
  return { ...brief, rereview: { replies: quoted, ...(changed.length > 0 && { body: changed }), ...(decided.length > 0 && { decisions: decided }), ...(amended.length > 0 && { planDecisions: amended }), ...(unsupported.length > 0 && { unsupported }), ...(askedDecision && { askedDecision }) } };
}

/**
 * The lines of the ticket's decisions that changed since `look` (A11-250): for a pull request a run holds, the decisions its ticket states now, against the decisions the head's last start was briefed with. Empty when no run holds the pull request
 * (no ticket is known), or the look is older than decisions were kept and so does not know them: such a head is re-reviewed by a reply or the body only. The deciding agent's decision to uphold the review is no change the reviewer is asked about: the worker answers the review (A11-553). Nor are the board's records of links alone (HEY-365): they answer no review.
 * @param look the head's last look, if any
 * @param held the run that holds the pull request, if one does
 */
export function decisionsChangeSince(look: Look | undefined, held: Entry | undefined): ReviewBodyLine[] {
  if (held === undefined || look?.decisions === undefined) return [];

  const now = decisionsOf(held.ticket.description) ?? "";
  const lines = changedLines(withoutBoardRecords(look.decisions, held.boardRecords), withoutBoardRecords(now, held.boardRecords)).filter(({ text }) => !isAskingNothingOfReviewer(text));
  return areLinksOnly(lines) ? [] : lines;
}

/** Whether the changed `lines` of the Decisions only record links. PURE. */
function areLinksOnly(lines: readonly ReviewBodyLine[]): boolean {
  const of = (kind: ReviewBodyLine["kind"]): string[] => lines.filter((line) => line.kind === kind).map(({ text }) => text);
  return isLinksOnly({ added: of("added"), removed: of("removed") });
}
