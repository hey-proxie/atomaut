// @ts-check
import type { TicketRead } from "../../ticket-source/ticket-read.types.ts";
import type { Queue } from "../queue-entries-and-outcomes.ts";
import { replace } from "../queue-entries-and-outcomes.ts";
import { logEvent, shortReason } from "../run-log.ts";
import type { AutoAnswer } from "./auto-answer-record.types.ts";
import type { AfterAutoOutcome } from "./queue-answer.types.ts";

/**
 * Record that ticket `key`'s description is now `read`, in the run's copy of the ticket. A key not on the queue changes nothing. The reviewer's brief reads the description, so without this a review after the answer would be briefed without the decision.
 *
 * @param queue the board's queue
 * @param key the ticket's key
 * @param read the ticket's description as read after the answer was written
 */
export function recordAnswer(queue: Queue, key: string, read: TicketRead): Queue {
  return replace(queue, key, (entry) => ({ ...entry, ticket: { ...entry.ticket, description: read.description } }));
}

/**
 * Record `read` as the text the run is briefed against, for a run that was briefed with the text the board added its entry to. A run briefed with an older text is not moved, so an edit a person made meanwhile is
 * still seen as a change to the run, along with the entry. A plan made with the answer would otherwise be read as stale and planned a second time.
 *
 * @param queue the board's queue
 * @param key the ticket's key
 * @param read the ticket's text the run is now briefed against
 */
export function moveBriefing(queue: Queue, key: string, read: TicketRead): Queue {
  return replace(queue, key, (entry) => ({ ...entry, briefedAgainst: read }));
}

/** {@link moveBriefing} for the agent of a planner's round: `queue` with `read` as the text ticket `key`'s planner read, since that agent was told the answer and the worker was not (HEY-253). PURE. */
export function movePlannerRead(queue: Queue, key: string, read: TicketRead): Queue {
  return replace(queue, key, (entry) => ({ ...entry, plannerRead: read }));
}

/**
 * Log, once the run has been told, that a person answered it through the answer route.
 *
 * @param queue the board's queue
 * @param key the ticket's key
 * @param now the time the answer was logged, in milliseconds
 */
export const logAnswered = (queue: Queue, key: string, now: number): Queue => logEvent(queue, key, { at: now, body: { kind: "answered", by: "answer" } });

/**
 * Record that the answerer answered ticket `key`'s question, and log it, which counts it in the day's tally apart from a person's answers. A key not on the queue changes nothing. The agent was idle when it was told, so an idle pane with no new outcome is not a run that stopped until it is seen working on the answer (`stoppedWithNoOutcome`). An answer to a reviewer's ask (`pull`) is told to no agent, so it says nothing of the pane. PURE.
 *
 * @param queue the board's queue
 * @param key the ticket's key
 * @param answered the answer the answerer gave, with its confidence and sources
 */
export function recordAutoAnswer(queue: Queue, key: string, answered: AutoAnswer): Queue {
  if (queue.entries.every((entry) => entry.ticket.key !== key)) return queue;
  const recorded = replace(queue, key, (entry) => ({ ...entry, autoAnswer: answered, ...(answered.pull === undefined && { seenWorking: false }) }));
  return logEvent(recorded, key, { at: answered.at, body: { kind: "auto-answered", answer: shortReason(answered.answer) ?? answered.answer, confidence: answered.confidence, sources: answered.sources.map(({ label }) => label) } });
}

/**
 * Record that a person answered ticket `key`'s run at `now` while it held an automatic answer that is still open: `overruled` when their answer replaces it, `closed` when they answered a later question
 * instead, after which it can no longer be overruled. A run with no open automatic answer is not changed. PURE.
 *
 * @param queue the board's queue
 * @param key the ticket's key
 * @param options the person's answer, as it was timed and how it related to the automatic one
 * @param options.now the time the person answered, in milliseconds
 * @param options.how `overruled` or `closed`, as the person's answer replaced or followed the automatic one
 */
export function recordPersonAfterAuto(queue: Queue, key: string, { now, how }: AfterAutoOutcome): Queue {
  return replace(queue, key, (entry) => {
    const answered = entry.autoAnswer;
    if (answered === undefined || answered.overruledAt !== undefined || answered.closedAt !== undefined) return entry;
    return { ...entry, autoAnswer: { ...answered, ...(how === "overruled" ? { overruledAt: now } : { closedAt: now }) } };
  });
}
