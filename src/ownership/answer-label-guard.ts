import { CLAIM_RECORD_MARKER } from "../claims/claim-labels.ts";

export type AnswerLabelFacts = {
  /** The row's state as the writer read it: `OPEN` or `CLOSED` (any case). */
  state: string;
  /** The row's newest comment (by anyone), or `null` for a row with none. `createdAt` is an ISO timestamp. */
  lastComment: { body: string; createdAt?: string } | null;
  /** The session the label would wake (the part after `answer:`). */
  session: string;
  /** When `answer:<session>` was ALREADY added to this row (the `labeled` events): a label given after the newest comment has been raised for it, and is not raised again. */
  labelledAt?: string[];
};

const FENCE = /```[\s\S]*?```/g;

/**
 * A question is a `?` outside code fences: a fenced command's `?` is a glob or a ternary, not the author asking.
 * @param body the comment's markdown text
 */
const asksSomething = (body: string): boolean => body.replace(FENCE, "").includes("?");

const namesSession = (body: string, session: string): boolean =>
  new RegExp(`(^|[^A-Za-z0-9_-])${session.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^A-Za-z0-9_-])`, "i").test(body);

/**
 * Whether a label was added at or after the newest comment, or `null` when a stamp cannot be read.
 * An unparseable stamp is `NaN`, which compares false both ways, so the caller must test for it: a stamp that cannot be read is never "before".
 * @param labelledAt the times the label was added to the row
 * @param commentAt the newest comment's time, or undefined when it has none
 */
const raisedAfter = (labelledAt: string[], commentAt: string | undefined): boolean | null => {
  if (labelledAt.length === 0) return false;
  const commented = Date.parse(commentAt ?? "");
  const stamps = labelledAt.map((at) => Date.parse(at));
  if (Number.isNaN(commented) || stamps.some(Number.isNaN)) return null;
  return stamps.some((at) => at >= commented);
};

/**
 * The label means "this session owes an answer", so a closed row, or a row whose newest comment asks nothing, is refused.
 * The newest comment decides, so a question answered by a later comment is no longer owed; an unreadable newest comment is a refusal, never "allowed".
 * A question is raised once: a label given after the newest comment is not given again on a replay.
 * It returns the reason rather than a boolean, so the caller can log why a label was skipped.
 * @param facts the row as the writer read it, and the label it would add
 * @param facts.state the row's state, `OPEN` or `CLOSED`
 * @param facts.lastComment the row's newest comment, or null when it has none
 * @param facts.session the session the label would wake
 * @param facts.labelledAt when the label was already added to the row, if it was
 * @returns `null` when the label may be added, else the reason it may not.
 */
export function answerLabelRefusal({ state, lastComment, session, labelledAt = [] }: AnswerLabelFacts): string | null {
  if (state.toUpperCase() !== "OPEN") return `the row is ${state.toUpperCase() || "of unknown state"}, and a closed row owes nobody an answer`;
  if (lastComment === null) return `the row has no comment, so there is no question for ${session} to answer`;
  const raised = raisedAfter(labelledAt, lastComment.createdAt);
  if (raised === null) return `an earlier ${session} label is on the row and the newest comment's time cannot be compared with it, so it is not raised again`;
  if (raised) return `${session} was already labelled after the newest comment, so the question has been raised once and is not raised again`;
  const body = lastComment.body ?? "";
  if (body.includes(CLAIM_RECORD_MARKER) && /\breleased by\b/.test(body) && namesSession(body, session)) return null;
  if (!asksSomething(body)) return `the newest comment asks nothing (no question mark outside a code fence), so ${session} would be woken with nothing to answer`;
  if (!namesSession(body, session)) return `the newest comment asks a question but does not name ${session}`;
  return null;
}
