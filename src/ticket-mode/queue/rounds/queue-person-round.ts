// @ts-check
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import type { Entry, Queue } from "../queue-entries-and-outcomes.ts";
import { logEvent } from "../run-log.ts";
import type { RoundCause } from "../run-log.types.ts";

/** The ways a person's word queues a round: Respond, approving draft pull requests, and talking to the run. Each names the round it queues. */
const PERSON_ROUND = { respond: "asked", approve: "approved", talk: "talk" } as const satisfies Record<string, RoundCause>;

/**
 * The events for a person's word that queued a round for `before`, the run as it was: that a person answered it, when it read Needs you, and then the round, with `reason` the conflict it answers, if any (A11-219).
 * `queued` is the queue with the round already in it. PURE.
 * @param queued the queue, with the round already in it
 * @param before the run as it was before the person's word
 * @param options the way the word came, when the events are logged, and the conflict the round answers
 * @param options.by the way the word came: respond, approve or talk
 * @param options.now the time the events are logged at
 * @param options.reason the conflict the round answers, or null
 */
export function loggedPersonRound(queued: Queue, before: Entry, { by, now, reason }: { by: keyof typeof PERSON_ROUND; now: number; reason: string | null }): Queue {
  const key = before.ticket.key;
  const answered = runStatus(before) === "needs-you" ? logEvent(queued, key, { at: now, body: { kind: "answered", by } }) : queued;
  return logEvent(answered, key, { at: now, body: { kind: "round", cause: PERSON_ROUND[by], reason } });
}
