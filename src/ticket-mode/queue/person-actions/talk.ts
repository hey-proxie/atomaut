import { runActions } from "../../board-view/pull-status-and-notes/run-actions.ts";
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import { type Entry, find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { talkRound } from "../queue-entries-and-outcomes/resumed-rounds.ts";
import { loggedPersonRound } from "../rounds/queue-person-round.ts";
import { logEvent } from "../run-log.ts";
import type { TalkFailure } from "../run-log.types.ts";

/**
 * A person opened a finished run's saved session to talk to its agent. The ticket goes back on the queue as a talk session, at the end. A batch planner's tickets share
 * one session, so every ticket of the batch that offers Talk is queued with it, at the same time, and starts in one pane. Nothing changes for a run that is not
 * finished, one parked (its terminal is open already), or one a session cannot help: it concluded with nothing more to do.
 * @param queue the queue the finished run is on
 * @param key the key of the finished run whose saved session is opened
 * @param now the time the talk session is queued at
 */
export function talk(queue: Queue, key: string, now: number): Queue {
  const entry = find(queue, key);
  if (!canTalk(entry)) return queue;
  const together = entry.batch === undefined ? [entry] : queue.entries.filter((other) => other.batch === entry.batch && canTalk(other));
  const keys = new Set(together.map(({ ticket }) => ticket.key));
  const queued = { ...queue, entries: [...queue.entries.filter(({ ticket }) => !keys.has(ticket.key)), ...together.map((member) => talkRound(member, now))] };
  let next: Queue = queued;
  for (const member of together) next = loggedPersonRound(next, member, { by: "talk", now, reason: null });
  return next;
}

/** Whether a talk session can be opened for `entry`: its run is finished, its terminal is closed, and it ended with something to talk about. PURE. */
function canTalk(entry: Entry | undefined): entry is Entry {
  return entry !== undefined && entry.phase === "finished" && !isParked(entry) && runActions(entry).includes("talk");
}

/**
 * A talk session that could not start: the run it replaced goes back on the board as it was, and the log says so. A run that is no talk session is left alone.
 * @param queue the queue the talk session is on
 * @param key the key of the ticket whose talk session failed
 * @param failure when the start failed, which the event is logged at, and the first line of why
 * @param failure.now when the start failed, in milliseconds
 * @param failure.reason the first line of why, or left out when nothing was said
 */
export function talkFailed(queue: Queue, key: string, { now, reason }: TalkFailure = {}): Queue {
  const entry = find(queue, key);
  if (!entry?.talk || !entry.talkFrom) return queue;
  const { talkFrom } = entry;
  const restored = replace(queue, key, () => ({ ...talkFrom }));
  return logEvent(restored, key, { at: now, body: { kind: "talk-dropped", step: "failed", ...(reason && { reason }) } });
}

