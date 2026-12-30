// @ts-check
/**
 * Which run a person's answer may go to: one waiting on them, or one whose automatic answer they overrule, and a request that is well formed.
 */

import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import { isBadName,WHO_CHARS } from "../../decisions/answer-decision.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { SETTLED } from "../../queue/queue-entries-and-outcomes.ts";
import type { AutoAnswer } from "../../queue/ticket-reads/auto-answer-record.types.ts";
import type { Answer } from "../pool-answer.types.ts";
import type { OverrulableEntry } from "./answer-refusals.types.ts";

/** The most characters of an answer the route takes: a decision, not a document. */
export const ANSWER_CHARS = 4000;

/**
 * Whether an automatic answer is there and still open: no person has overruled it, or answered a later question of the run. PURE.
 * @param answered the automatic answer the run holds, if any
 */
const isOpen = (answered: AutoAnswer | undefined): answered is AutoAnswer => answered !== undefined && answered.overruledAt === undefined && answered.closedAt === undefined;

/** The automatic answer on `entry` to a question of the run's own, which the answer route overrules; one to a reviewer's ask is overruled by a decision on the ticket (HEY-52). */
const ownAnswerOf = (entry: Entry) => (entry.autoAnswer?.pull === undefined ? entry.autoAnswer : undefined);

/**
 * Whether a person's answer to `entry` overrules an automatic one (A11-438): the answerer answered the run's question, no person has answered the run since, the run is running or parked on something other than a new
 * question, and its ticket is not settled in the tracker. PURE.
 */
export function isOverruling(entry: Entry | undefined): entry is OverrulableEntry {
  if (entry === undefined || entry.talk === true || !isOpen(ownAnswerOf(entry))) return false;
  const live = entry.phase === "running" || (isParked(entry) && entry.outcome?.kind !== "needs-human");
  return live && !SETTLED.has(entry.trackerState ?? "");
}

/**
 * Why `key`'s run is not waiting on a person, or null when it is: finished on a `needs-human` the board could read, and its ticket not settled in the tracker. PURE.
 * @param key the ticket's key
 * @param entry the run, when the board has it
 */
export function waitingRefusal(key: string, entry: Entry | undefined): string | null {
  if (entry === undefined) return `${key} is not on the board`;
  if (entry.talk === true) return `${key} is a talk session, which a person is talking to in its terminal`;
  if (entry.phase !== "finished") return `${key} is ${entry.phase === "queued" ? "queued" : "still running"}, not waiting on a person`;
  if (SETTLED.has(entry.trackerState ?? "")) return `${key}'s ticket is ${entry.trackerState === "completed" ? "completed" : "closed"} in the tracker, so nothing waits for an answer`;
  if (entry.outcome?.kind !== "needs-human") return `${key} is not waiting on a person: its run ended ${entry.outcome?.kind ?? "with no outcome"}`;
  if (entry.outcome.unreadable === true) return `${key}'s outcome file could not be read, so there is no question to answer`;
  return null;
}

/**
 * Why the request itself is refused, or null: the answer is text of at most {@link ANSWER_CHARS}, and a name is one line of at most {@link WHO_CHARS}. PURE.
 * @param given the person's request
 * @param given.answer the answer text
 * @param given.who the name the person gave, if any
 */
export function requestRefusal({ answer, who }: Answer): string | null {
  if (answer.trim() === "") return "the answer is empty";
  if (answer.trim().length > ANSWER_CHARS) return `the answer is over ${ANSWER_CHARS} characters`;
  if (who !== undefined && isBadName(who)) return `who is one line of at most ${WHO_CHARS} characters`;
  return null;
}
