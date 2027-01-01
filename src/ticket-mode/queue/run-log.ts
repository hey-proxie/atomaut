// @ts-check
import { factOf } from "../../lib/unreadable.ts";
import { boardStopReason, itemAsked } from "../decisions/escalation.ts";
import { countAutoAnswer, countNeedsYou, countPersonAnswer } from "./interventions.ts";
import type { Queue } from "./queue-entries-and-outcomes.ts";
import type { ApprovedPull, EventAt, EventBody, EventCounter, KeyedPull, MergedWith, QueuedMark, RoundKeyAt, RoundMark, RunEvent, RunEventMatch } from "./run-log.types.ts";

/** Why a `merged` event names no commit. */
export const COMMIT_NOT_SAID = "the code host did not say which commit merged it";
export type { RunEvent } from "./run-log.types.ts";

/** The most events kept for one ticket: its last ones. */
export const RUN_LOG_MAX = 200;

/** The most logs kept for tickets no longer on the queue (dismissed or removed): the ones whose last event is newest. */
export const GONE_LOGS_MAX = 50;

/** The longest a reason is kept in an event: the first line of what was said, cut here. */
const REASON_MAX = 160;

/** The longest a re-reviewer's reasons are kept in a `rereview` event (A11-290): the whole verdict file, cut here. */
export const REREVIEW_REASONS_MAX = 2000;

/**
 * The log of ticket `key`, oldest event first; empty when it has none. The log is kept on the queue by ticket, not on the entry: `dismiss` and `remove` delete the entry, and the re-queues rebuild it from named fields, so a log on the entry would lose its last line.
 * @param queue the queue whose run log is read
 * @param key the ticket's key
 */
export const logOf = (queue: Queue, key: string): readonly RunEvent[] => queue.runLog?.[key] ?? [];

/**
 * `queue` with the newest `queued` event of each ticket of `keys` marked with `origin`: queued by the board, for the reason it gives (A11-559). A ticket whose log holds no `queued` event is left as it is. PURE.
 * @param queue the queue the tickets were just added to
 * @param keys the tickets the board queued
 * @param mark who queued them and why, and which tickets were filed for a finding (HEY-324), whose event says so
 */
export function markQueuedBy(queue: Queue, keys: readonly string[], mark: QueuedMark): Queue {
  const { findings, ...origin } = mark;
  const marked = (key: string, events: readonly RunEvent[]): readonly RunEvent[] => {
    const at = events.findLastIndex((event) => event.kind === "queued");
    const added = { ...origin, ...(findings?.has(key) === true && { finding: true as const }) };
    return at === -1 ? events : events.map((event, index) => (index === at && event.kind === "queued" ? { ...event, ...added } : event));
  };
  const logs = Object.fromEntries(Object.entries(queue.runLog ?? {}).map(([key, events]) => [key, keys.includes(key) ? marked(key, events) : events]));
  return { ...queue, runLog: logs };
}

/** The events an operator run's retry or respond logs that would else read as a person's. */
const OPERATOR_MARKED: ReadonlySet<RunEvent["kind"]> = new Set<RunEvent["kind"]>(["round", "answered", "requeued"]);

/**
 * `queue` with each round, answer and requeue of ticket `key` logged at or after `since` marked as the operator run's (HEY-636): the board did it, not a person. PURE.
 * @param queue the queue the operator acted on
 * @param key the ticket's key
 * @param since when the operator's action began
 */
export function markByOperator(queue: Queue, key: string, since: number): Queue {
  const events = logOf(queue, key);
  const isItsOwn = (event: RunEvent): boolean => event.at >= since && OPERATOR_MARKED.has(event.kind);
  if (!events.some(isItsOwn)) return queue;
  return { ...queue, runLog: { ...queue.runLog, [key]: events.map((event) => (isItsOwn(event) ? { ...event, operator: true as const } : event)) } };
}

/**
 * `queue` with the newest `queued` event of ticket `key` marked as taken over (HEY-632): a person has queued the ticket since, so it is a person's. Who queued it and why stay. A log with no such event is left as it is. PURE.
 * @param queue the queue the ticket is on
 * @param key the ticket's key
 */
export function markTakenOver(queue: Queue, key: string): Queue {
  const events = logOf(queue, key);
  const at = events.findLastIndex((event) => event.kind === "queued");
  if (at === -1) return queue;
  const taken = events.map((event, index) => (index === at && event.kind === "queued" ? { ...event, taken: true as const } : event));
  return { ...queue, runLog: { ...queue.runLog, [key]: taken } };
}

/**
 * `queue` with the `round` event just logged for ticket `key`, at `at`, marked as answering nobody's words (HEY-305). A log that does not end with it, as when the run was handed back instead, is left as it is. PURE.
 * @param queue the queue the round was just queued on
 * @param key the ticket's key
 * @param at when the round was queued
 */
export function markStateOnly(queue: Queue, key: string, at: number): Queue {
  return markRound(queue, { key, at }, { stateOnly: true });
}

/**
 * `queue` with the `round` event just logged for ticket `key`, at `at`, marked as answering only the reviewer's requested changes on `blocks` (HEY-363), as {@link markStateOnly} marks its own. PURE.
 * @param queue the queue the round was just queued on
 * @param round the round's ticket and when it was queued
 * @param round.key the ticket's key
 * @param round.at when the round was queued
 * @param blocks the pull requests whose requested changes the round answers, with the head of each
 */
export function markBlocks(queue: Queue, round: RoundKeyAt, blocks: readonly ApprovedPull[]): Queue {
  return markRound(queue, round, { blocks });
}

/** `queue` with `mark` on the `round` event that ends the log of `key` and was logged at `at`; as it is when the log does not end with one. PURE. */
function markRound(queue: Queue, { key, at }: RoundKeyAt, mark: RoundMark): Queue {
  const log = logOf(queue, key);
  const last = log.at(-1);
  if (last?.kind !== "round" || last.at !== at) return queue;
  return { ...queue, runLog: { ...queue.runLog, [key]: [...log.slice(0, -1), { ...last, ...mark }] } };
}

/**
 * `queue` with the `merged` event of the pull request `pull` names amended in place with `merged`'s commit and time (HEY-171), the way {@link markQueuedBy} amends a `queued` event. An event that already holds a commit (null counts: the host was
 * asked and did not say) is left as it is, and so is a log with no such event. PURE.
 * @param queue the queue whose log is amended
 * @param pull the ticket's key and the pull request's address
 * @param merged the commit and time the host read
 */
export function markMergedWith(queue: Queue, pull: KeyedPull, merged: MergedWith): Queue {
  const events = queue.runLog?.[pull.key];
  if (events === undefined) return queue;
  const amended = events.map((event) => (event.kind === "merged" && event.url === pull.url && event.commit === undefined ? { ...event, ...mergedFields(merged) } : event));
  return { ...queue, runLog: { ...queue.runLog, [pull.key]: amended } };
}

/**
 * The fields a `merged` event carries of what the host said: a commit it did not say is a read that failed, and a time it did not say is left out. PURE.
 * @param said the commit and time the host read
 */
export function mergedFields(said: MergedWith) {
  const { commit, mergedAt } = said;
  return { commit: factOf(commit, COMMIT_NOT_SAID), ...(mergedAt !== null && { mergedAt }) };
}

/**
 * Whether the last thing that happened to ticket `key`'s run on this board left the ticket to a person ({@link leftToAPersonBy}). PURE.
 * @param queue the queue, whose run log is read
 * @param key the ticket's key
 */
export const isLeftToAPerson = (queue: Queue, key: string): boolean => leftToAPersonBy(queue, key) !== null;

/**
 * How the last thing that happened to ticket `key`'s run on this board left the ticket to a person: `removed` when a person took the queued run off the board, `needs-human` when the run ended with that outcome (the run log does not keep which
 * item of the escalation list it named, so every such end counts), or null when it did not. PURE.
 * @param queue the queue, whose run log is read
 * @param key the ticket's key
 */
export function leftToAPersonBy(queue: Queue, key: string): "removed" | "needs-human" | null {
  const last = logOf(queue, key).findLast(({ kind }) => ["finished", "queued", "started", "removed", "resumed"].includes(kind));
  if (last?.kind === "removed") return "removed";
  return last?.kind === "finished" && last.outcome === "needs-human" ? "needs-human" : null;
}

/**
 * Whether ticket `key`'s log holds an event that `matches`.
 * @param queue the queue whose run log is read
 * @param key the ticket's key
 * @param matches the test an event must pass
 */
export const hasLogEvent = (queue: Queue, key: string, matches: RunEventMatch): boolean => logOf(queue, key).some(matches);

/**
 * Append `body` to ticket `key`'s log, at `at`, count a Needs-you event as one person-intervention that day (A11-257) and an answer by who gave it (A11-438), and keep the log's last {@link RUN_LOG_MAX} events, the newest `queued` one among them ({@link lastEvents}), and the logs of the {@link GONE_LOGS_MAX} tickets that ended most recently. With no `at` it logs nothing:
 * a caller that has no clock is a pure helper's, which records no time. PURE.
 * @param queue the queue the event is logged on
 * @param key the ticket's key
 * @param options when the event happened, and the event without its time
 * @param options.at when the event happened, in milliseconds, or undefined to log nothing
 * @param options.body the event, without its time
 */
export function logEvent(queue: Queue, key: string, { at, body }: EventAt): Queue {
  if (at === undefined) return queue;
  const event: RunEvent = { ...withStopNamed(queue, key, body), at };
  const kept = lastEvents([...logOf(queue, key), event]);
  const logged = { ...queue, runLog: withoutOldGone(queue, { ...queue.runLog, [key]: kept }) };
  if (doesRepeat(queue, key, event)) return logged;
  return countedOf(body)?.(logged, at) ?? logged;
}

/**
 * The last {@link RUN_LOG_MAX} of `events`. The newest `queued` one stays however old it is, in place of the oldest of the rest: it says who queued the run (HEY-523). PURE.
 * @param events a ticket's log, the oldest first
 */
function lastEvents(events: readonly RunEvent[]): RunEvent[] {
  const kept = events.slice(-RUN_LOG_MAX);
  const queued = events.findLast(({ kind }) => kind === "queued");
  return queued === undefined || kept.includes(queued) ? kept : [queued, ...kept.slice(1)];
}

/**
 * `body`, an event of ticket `key` on `queue`, with a Needs-you reason that says which item of the escalation list it is, or that it is on none (HEY-136): every writer's event passes here, so the board's own stops are named as a run's are. A talk session's stop
 * only says it waits for the person in its terminal, and stays as written. PURE.
 * @param queue the queue the event is logged on
 * @param key the ticket's key
 * @param body the event to name
 */
function withStopNamed(queue: Queue, key: string, body: EventBody): EventBody {
  const entry = queue.entries.find((each) => each.ticket.key === key);
  if (body.kind !== "needs-you" || entry?.talk === true) return body;
  const reason = boardStopReason(body.reason, itemAsked(entry?.outcome, (asked) => shortReason(asked) === body.reason));
  return { ...body, reason: shortReason(reason) ?? reason };
}

/**
 * The first line of `text`, trimmed and cut to a short line; null when it has no words. PURE.
 * @param text the text whose first line is kept
 */
export function shortReason(text: string): string | null {
  const line = text.split("\n").map((each) => each.trim()).find((each) => each !== "");
  if (line === undefined) return null;
  return line.length > REASON_MAX ? `${line.slice(0, REASON_MAX - 1)}…` : line;
}

/**
 * How an event counts in the day's tally, or undefined when it does not: a Needs-you card is a person-intervention (A11-257), and a question answered by the answerer, or by a person through the answer route, is counted
 * apart by who answered it (A11-438). PURE.
 * @param body the event being logged
 */
function countedOf(body: EventBody): EventCounter | undefined {
  if (body.kind === "needs-you") return countNeedsYou;
  if (body.kind === "auto-answered") return countAutoAnswer;
  return isPersonAnswer(body) ? countPersonAnswer : undefined;
}

/**
 * Whether `event` is the one ticket `key`'s log ends with, the same at the same time: logged twice, it is one person-intervention.
 * @param queue the queue whose run log is read
 * @param key the ticket's key
 * @param event the event to compare with the log's last one
 */
function doesRepeat(queue: Queue, key: string, event: RunEvent): boolean {
  const last = logOf(queue, key).at(-1);
  return last !== undefined && JSON.stringify(last) === JSON.stringify(event);
}

/**
 * The logs with those of tickets no longer on the queue cut to the {@link GONE_LOGS_MAX} whose last event is newest, a tie going to the one logged later. PURE.
 * @param queue the queue whose entries say which tickets are still on it
 * @param logs the run logs to cut, by ticket key
 */
function withoutOldGone(queue: Queue, logs: Readonly<Record<string, readonly RunEvent[]>>): Readonly<Record<string, readonly RunEvent[]>> {
  const onQueue = new Set(queue.entries.map((entry) => entry.ticket.key));
  const gone = Object.keys(logs).filter((key) => !onQueue.has(key));
  if (gone.length <= GONE_LOGS_MAX) return logs;
  const lastAt = (key: string): number => logs[key]?.at(-1)?.at ?? 0;
  const dropped = new Set(gone.map((key, order) => ({ key, order })).toSorted((a, b) => lastAt(b.key) - lastAt(a.key) || b.order - a.order).slice(GONE_LOGS_MAX).map(({ key }) => key));
  return Object.fromEntries(Object.entries(logs).filter(([key]) => !dropped.has(key)));
}

/** Whether `body` is a person's answer to a question, which the day's tally counts: through the answer route, or by a decision that answers a reviewer's ask (HEY-52). PURE. */
function isPersonAnswer(body: EventBody): boolean {
  return body.kind === "answered" && (body.by === "answer" || body.by === "decision");
}
