// @ts-check
import type { Verdict } from "../../review/review-verdict.types.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { find, replace, reviewRound, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import type { PlannerDecision, Standoff } from "./standoff-types.ts";
import { countStandoffSettled } from "./interventions.ts";
import { logEvent, REREVIEW_REASONS_MAX, shortReason } from "./run-log.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/** What a re-review that the verdict door refused came to: the pull request and head, the reviewer's block the worker answered (null when its text was not read), the verdict the re-reviewer wrote, its file as it wrote it, and the worker's replies on the pull request (null when none was read). */
export type RereviewResult = Readonly<{ url: string; head: string; blockAt?: string; review: string | null; verdict: Verdict; reasons: string; reply: string | null; decisions: string | null }>;

/**
 * The text cut to `chars` characters, with an ellipsis when it was longer. PURE.
 * @param text the text to cut
 * @param chars the most characters the cut text keeps, the ellipsis included
 */
const cut = (text: string, chars: number): string => (text.length > chars ? `${text.slice(0, chars - 1).trimEnd()}…` : text);

/**
 * Whether the stand-off on `entry` is for pull request `url` at `head`. PURE.
 * @param standoff the stand-off the run holds, or none
 * @param url the pull request's address
 * @param head the pull request's head commit
 */
const isFor = (standoff: Standoff | undefined, url: string, head: string): standoff is Standoff => standoff?.url === url && standoff.head === head;

/**
 * A re-review of pull request `result.url` at `result.head` ended with the verdict door refusing it: the result is logged as a `rereview` event, with the reasons, and a `not-convinced` one opens the stand-off on the run that holds the pull
 * request (a finished one; any other run is mid-round, and its round reads the pull request itself). A stand-off already open for that head keeps its stage and takes the newest reasons and reply, and a `needs-decision` one drops it (HEY-82).
 * The verdict door refuses a second review at an equal patch, so without this record a re-review that stays not convinced leaves nothing: no result, no round, and a card for a person thirty minutes later. PURE.
 * @param queue the queue the run is in
 * @param key the run's ticket key
 * @param options the re-review's result, and when the re-review ended, when given
 * @param options.result the re-review's result: the pull request, its head, and what the reviewer wrote
 * @param options.now when the re-review ended, when given
 */
export function recordRereview(queue: Queue, key: string, { result, now }: { result: RereviewResult; now?: number }): Queue {
  const { url, head, blockAt, review, verdict, reasons, reply, decisions } = result;
  const said = { ...(blockAt === undefined ? {} : { blockAt }), review, reasons, reply, decisions };
  const logged = logEvent(queue, key, { at: now, body: { kind: "rereview", url, head, verdict, reasons: cut(reasons.trim(), REREVIEW_REASONS_MAX) } });
  if (verdict === "needs-decision") return replace(logged, key, (entry) => (isFor(entry.standoff, url, head) ? withoutKeys(entry, "standoff") : entry));
  if (verdict !== "not-convinced") return logged;
  return replace(logged, key, (entry) => {
    if (entry.phase !== "finished") return entry;
    const standoff: Standoff = isFor(entry.standoff, url, head) ? { ...entry.standoff, ...said } : { url, head, ...said, stage: "open" };
    return { ...entry, standoff };
  });
}

/**
 * Whether a stand-off round of kind `stage` may start from the stand-off's stage now: the deciding agent's only from `open`, the worker's from `open` (no decision disputed) or `planned` (the deciding agent has decided), except after an `overridden` decision (A11-553):
 * the review's block was a defect, so the worker has nothing to answer, and the re-review the changed Decisions summon is the round that follows. PURE.
 * @param standoff the stand-off the run holds
 * @param stage the round's kind: `planner` for the deciding agent's round, `worker` for the worker's
 */
const startsFrom = (standoff: Standoff, stage: "planner" | "worker"): boolean => {
  if (stage === "planner") return standoff.stage === "open";
  return standoff.stage === "open" || (standoff.stage === "planned" && standoff.planner?.decision !== "overridden");
};

/** Whether `entry` is a finished run whose stand-off a round of kind `stage` may start from. PURE. */
const mayRoute = (entry: Entry | undefined, stage: "planner" | "worker"): entry is Entry & { standoff: Standoff } => entry?.phase === "finished" && entry.standoff !== undefined && startsFrom(entry.standoff, stage);

/**
 * The run's round for its stand-off, as a review round of the same worker's pull requests that carries `feedback`: the planner's (`stage: "planner"`, the run starts as the planner, with the review, the reply and the re-review) or the worker's
 * (`stage: "worker"`, with the re-reviewer's reasons and what the planner decided). It counts toward no cap, so `rounds` is carried as it is. A run that is not finished, or has no stand-off a round of that kind may start from, is left alone.
 * Each head's stand-off is routed once, so it cannot repeat: to the planner first when the worker's reply disputes a decision of the plan or the ticket, the only one who can change such a decision, then to the worker. PURE.
 * @param queue the queue the run is in
 * @param key the run's ticket key
 * @param options the round's kind, the text the round is given as its feedback, and when the round is queued
 * @param options.stage the round's kind: `planner` or `worker`
 * @param options.feedback the text the round is given as its feedback
 * @param options.now when the round is queued
 */
export function standoffRound(queue: Queue, key: string, { stage, feedback, now }: { stage: "planner" | "worker"; feedback: string; now: number }): Queue {
  const entry = find(queue, key);
  if (!mayRoute(entry, stage)) return queue;
  const { standoff } = entry;
  const round: Entry = { ...reviewRound(entry, openPulls(entry), now), feedback, ...(entry.rounds === undefined ? {} : { rounds: entry.rounds }), standoff: { ...standoff, stage } };
  const queued = { ...queue, entries: [...queue.entries.filter((each) => each.ticket.key !== key), round] };
  const routed = logEvent(queued, key, { at: now, body: { kind: "round", cause: stage === "planner" ? "standoff-planner" : "standoff-worker", reason: shortReason(feedback) } });
  return logEvent(routed, key, { at: now, body: { kind: "standoff", url: standoff.url, head: standoff.head, step: stage, detail: stage === "worker" && standoff.planner !== undefined ? `the planner ${standoff.planner.decision} the decision` : null } });
}

/**
 * The planner's round ended having decided (`decision`, with its `reason`): the stand-off is `planned`, and what the planner decided is kept for the worker's round and the card. PURE.
 * @param queue the queue the run is in
 * @param key the run's ticket key
 * @param options what the planner decided, and why, and when the planner's round ended
 * @param options.decision what the planner decided, and why
 * @param options.now when the planner's round ended
 */
export function plannerDecided(queue: Queue, key: string, { decision, now }: { decision: PlannerDecision; now: number }): Queue {
  const entry = find(queue, key);
  const standoff = entry?.standoff;
  if (entry === undefined || standoff === undefined || standoff.stage !== "planner") return queue;
  const decided = replace(queue, key, (held) => ({ ...held, standoff: { ...standoff, stage: "planned" as const, planner: decision, decidedAt: now } }));
  return logEvent(decided, key, { at: now, body: { kind: "standoff", url: standoff.url, head: standoff.head, step: "decided", detail: `${decision.decision}: ${shortReason(decision.reason) ?? "no reason given"}` } });
}

/** What the deciding agent decided and whether the ticket's Decisions hold it already (A11-553). */
export type Decided = Readonly<{ decision: PlannerDecision; recorded: boolean }>;

/** The deciding agent's decision on the stand-off of run `key` in `queue` is not in the ticket's Decisions yet (the tracker refused the write): the stand-off says so, and the board writes it again on its next watch (A11-553). PURE. */
export function decisionUnrecorded(queue: Queue, key: string): Queue {
  return replace(queue, key, (held) => (held.standoff === undefined ? held : { ...held, standoff: { ...held.standoff, recorded: false as const } }));
}

/** The deciding agent's decision of run `key` in `queue` is written into the ticket's Decisions at `now`: the stand-off no longer waits for it (A11-553). A stand-off with nothing to write is not changed. PURE. */
export function decisionRecorded(queue: Queue, key: string, now: number): Queue {
  const standoff = find(queue, key)?.standoff;
  if (standoff?.recorded !== false) return queue;
  const written = replace(queue, key, (held) => ({ ...held, standoff: withoutKeys(standoff, "recorded") }));
  return logEvent(written, key, { at: now, body: { kind: "standoff", url: standoff.url, head: standoff.head, step: "recorded", detail: null } });
}

/** What a contested block is (A11-553): the pull request and head the board saw blocked, the block's text as the reviewer wrote it, the worker's replies since the block, and when the board saw them. */
export type Contest = Readonly<{ url: string; head: string; review: string; reply: string; at: number }>;

/**
 * The worker answered a stale block with a reply and pushed nothing (A11-553): the stand-off the board opens in `queue` on run `key` for `contest`, with no re-review behind it, `reasons` being the block's own text. It goes to the deciding agent at once, whatever the reply says. A run that is not finished, or
 * that holds a stand-off for this head already, is left alone, so a head is contested once. PURE.
 */
export function contestOpened(queue: Queue, key: string, contest: Contest): Queue {
  const { url, head, review, reply, at } = contest;
  const entry = find(queue, key);
  if (entry?.phase !== "finished" || isFor(entry.standoff, url, head)) return queue;
  const standoff: Standoff = { url, head, review, reasons: review, reply, decisions: null, stage: "open", contested: true };
  return logEvent(replace(queue, key, (held) => ({ ...held, standoff })), key, { at, body: { kind: "standoff", url, head, step: "contested", detail: shortReason(reply) } });
}

/**
 * The worker's round for the stand-off ended: both routes that apply have ended, and the A11-213 flag may stand behind them. PURE.
 * @param queue the queue the run is in
 * @param key the run's ticket key
 */
export function workerRoundEnded(queue: Queue, key: string): Queue {
  return replace(queue, key, (entry) => (entry.standoff?.stage === "worker" ? { ...entry, standoff: { ...entry.standoff, stage: "done" as const } } : entry));
}

/**
 * The stand-off ended with no person (A11-290, the health number): the pull request is now at another head, or approved at the head the stand-off was about. The stand-off goes, and a `settled` event is logged once, with how. Read
 * on every watch of the run's heads, so a stand-off whose pull request merged or closed is dropped with its record. It is counted on the day it settled, so the chairman sees the route work. PURE.
 * @param queue the queue the run is in
 * @param key the run's ticket key
 * @param now when the stand-off is read, when given
 */
export function settleStandoff(queue: Queue, key: string, now?: number): Queue {
  const entry = find(queue, key);
  const standoff = entry?.standoff;
  const read = entry?.pullHeads?.[standoff?.url ?? ""];
  if (entry === undefined || standoff === undefined || read === undefined) return queue;
  const how = read.head !== standoff.head ? "a new head" : read.review === "approved" ? "an approval" : null;
  if (how === null) return queue;
  const rest = withoutKeys(entry, "standoff");
  const dropped = replace(queue, key, () => rest);
  const logged = logEvent(dropped, key, { at: now, body: { kind: "standoff", url: standoff.url, head: standoff.head, step: "settled", detail: `by ${how}` } });
  return now === undefined ? logged : countStandoffSettled(logged, now);
}
