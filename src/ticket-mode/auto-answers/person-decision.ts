// @ts-check
/**
 * module: what a person's decision that lands on a ticket does to the answerer's records (HEY-52) -- PURE. A decision that opens `Overrules the automatic answer` marks the run's automatic answer overruled (any later
 * person's decision outranks it, marked or not). A decision that lands on a run whose card asks a reviewer's question is a person's answer, counted once in the day's tally apart from the automatic ones.
 */
import { boardRecordsOf, changeApartFromRecords } from "../decisions/board-records.ts";
import { isAskingForWork } from "../decisions/decisions-change.ts";
import { isDecisionVerdictNote } from "../decisions/decision-verdict.ts";
import { recordPersonAfterAuto } from "../queue/queue-answer.ts";
import { find, replace, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent, logOf } from "../queue/run-log.ts";
import type { ReviewBodyLine } from "../../plugins/contracts/reviewer.types.ts";
import type { Heard, HeadLooked, LandedDecision } from "./person-decision.types.ts";

/** A decision's own words open with these, after its list mark and bold label. */
const OVERRULES = /^\s*(?:(?:[-*+]|\d+[.)])\s+)?(?:\*\*(?:[^*\n]+:\*\*\s*)?)?overrules the automatic answer\b/i;

/** The time of the one answer an overrule names, when it names one: `Overrules the automatic answer of <ISO time>`. */
const NAMED_TIME = /overrules the automatic answer of (\d{4}-\d\d-\d\dT[\d:.]+Z)/i;

/**
 * Whether a decision's `text` says it overrules the automatic answer given at `at`: a line of it opens that way, and names that time or none. PURE.
 *
 * @param text the decision as the person gave it
 * @param at when the answer was given, in ms
 */
export const doesOverrule = (text: string, at: number): boolean =>
  text.split("\n").some((line) => OVERRULES.test(line) && isTimeMeant(NAMED_TIME.exec(line)?.[1], at));

const isTimeMeant = (named: string | undefined, at: number): boolean => named === undefined || Date.parse(named) === at;

/**
 * `queue` once the Decisions of ticket `key` read as `after` where they read as `before`: the lines a person added mark the run's automatic answer overruled when they say so, and answer the reviewer's question its card asks. The board's own automatic entry counts as neither.
 *
 * @param queue the board's queue
 * @param key the ticket's key
 * @param landed the ticket's description before and after, and the time
 * @param landed.before the description before, or undefined when the run's copy of its ticket has none, so nothing can be told apart
 * @param landed.after the description after
 * @param landed.now the time
 */
export function personsDecisionLanded(queue: Queue, key: string, { before, after, now }: LandedDecision): Queue {
  if (before === undefined || find(queue, key) === undefined) return queue;
  const change = changeApartFromRecords(find(queue, key)?.decisionsHeard ?? before, after, boardRecordsOf(queue, key));
  if (!isAskingForWork(change) || !isListening(queue, key)) return queue;
  return heard(replace(queue, key, (entry) => ({ ...entry, decisionsHeard: after })), key, { added: change.added, now });
}

/** Whether a decision can do anything to the answerer's records of the run of `key` in `queue`: it asks a reviewer's question, or holds an automatic answer to overrule. A run that does neither is left as it is. */
function isListening(queue: Queue, key: string): boolean {
  return isOpenAsk(queue, key) || find(queue, key)?.autoAnswer !== undefined;
}

/** `queue` once the lines a person added to the Decisions of ticket `key` (`added`, at `now`) have overruled and answered what they do. */
function heard(queue: Queue, key: string, { added, now }: Heard): Queue {
  const overruled = overrule(queue, key, { added, now });
  return isOpenAsk(overruled, key) ? logEvent(overruled, key, { at: now, body: { kind: "answered", by: "decision" } }) : overruled;
}

/**
 * What an automatic answer to the reviewer's question on `url` at `head` adds to the Decisions, when the reviewer's last look at the head was before it, and nobody overruled it: the answer a re-review is owed, as the lines its brief quotes. The board leaves automatic entries out of every other comparison of the Decisions, so no worker round starts for one.
 *
 * @param held the run that holds the pull request
 * @param asked the pull request and head, and when the head was last looked at
 * @param asked.url the pull request's address
 * @param asked.head its head
 * @param asked.since when the reviewer's last look at the head was
 */
export function automaticAnswerSince(held: Entry | undefined, { url, head, since }: HeadLooked): ReviewBodyLine[] {
  const answered = held?.autoAnswer;
  const isFor = answered?.pull?.url === url && answered.pull.head === head && answered.overruledAt === undefined;
  return isFor && since !== undefined && answered.at > since ? [{ kind: "added", text: `* **Decision:** ${answered.answer} (the board's automatic answer)` }] : [];
}

/** `queue` with the automatic answer of the run of `key` marked overruled at `now`, when a line a person `added` overrules it; `queue` itself when none does or it has none open. */
function overrule(queue: Queue, key: string, { added, now }: Heard): Queue {
  const answered = find(queue, key)?.autoAnswer;
  const isOpen = answered !== undefined && answered.overruledAt === undefined && answered.closedAt === undefined;
  return isOpen && added.some((line) => doesOverrule(line, answered.at)) ? recordPersonAfterAuto(queue, key, { now, how: "overruled" }) : queue;
}

/** Whether the card of the run of `key` in `queue` asks a reviewer's question that no decision has been counted for yet: the ask is logged after the last one counted. */
function isOpenAsk(queue: Queue, key: string): boolean {
  if (!isDecisionVerdictNote(find(queue, key)?.handedBack)) return false;
  const last = logOf(queue, key).findLast((event) => event.kind === "needs-you" || (event.kind === "answered" && event.by === "decision"));
  return last?.kind !== "answered";
}
