/**
 * The orders the gate gives: the wake of a holder, the escalation to product-manager, and the order for each cycle move (agent-org#1426, #5009). Each names its cause, subject, discriminator and prompt; none does I/O.
 */
import { deadlockKey } from "../readings/b4-cycle.ts";
import type { DeadlockMove } from "../readings/b4-cycle.types.ts";
import { BLOCKING_ESCALATION_SESSION, DEADLOCK_ESCALATION_SESSION, deadlockEscalationText, deadlockWakeText, escalationText, type Incident, type PullRequestState, wakeText } from "./gate-messages.ts";

export type BlockingOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string };

const MS_PER_MINUTE = 60 * 1000;

export const minutesSince = (since: number, now: number): number => Math.max(0, Math.round((now - since) / MS_PER_MINUTE));

/**
 * Strip what a discriminator or cause key should not carry: a pull request's `#` and a repository's `/`.
 * @param text the discriminator or cause key to clean
 */
const slug = (text: string): string => text.replace(/[^\w.-]+/g, "-");

/**
 * The escalation order (agent-org#1426). It reuses `ready-row-unclaimable`, as the wake does, and no ledger line is written for it: an escalation is not a new failure.
 * @param incident the escalated episode
 * @param pullRequest the holder's pull request state, or `undefined` when none is read
 */
export function escalationOrder(incident: Incident, pullRequest: PullRequestState | undefined): BlockingOrder {
  const discriminator = `${incident.holder}-${incident.since}-escalated`;
  return { session: BLOCKING_ESCALATION_SESSION, cause: "ready-row-unclaimable", subject: incident.heldRows[0] === undefined ? `holder-${incident.holder}` : `row-${incident.heldRows[0]}`,
    discriminator, prompt: escalationText(incident, pullRequest), causeKey: `${BLOCKING_ESCALATION_SESSION}/lock-gridlock/${discriminator}` };
}

/**
 * The ledger ref of an episode: the holder and when it began, so a second episode is a second event and `repeatsIn` can see the class repeat.
 * @param incident the holder and when its episode began
 */
export function episodeRef(incident: Pick<Incident, "holder" | "since">): string {
  return `${incident.holder}@${new Date(incident.since).toISOString()}`;
}

/**
 * The wake order. `ready-row-unclaimable` is the existing judgment cause for "whose tree is it, and should it be released"; a new cause would be a change to the closed vocabulary.
 * @param incident the episode whose holder is woken
 */
export function wakeOrder(incident: Incident): BlockingOrder {
  const discriminator = `${incident.holder}-${incident.since}`;
  return { session: incident.holder, cause: "ready-row-unclaimable", subject: incident.heldRows[0] === undefined ? `holder-${incident.holder}` : `row-${incident.heldRows[0]}`,
    discriminator, prompt: wakeText(incident), causeKey: `${incident.holder}/lock-gridlock/${discriminator}` };
}

/**
 * The order for one move: the holder's wake, or the escalation. Both reuse `ready-row-unclaimable`, as the gridlock wake does: a new cause is a change to the closed vocabulary.
 * @param move the move to order
 * @param now the time of this tick, in ms
 */
export function deadlockOrder(move: DeadlockMove, now: number): BlockingOrder {
  const { deadlock, since } = move;
  const discriminator = `${slug(deadlockKey(deadlock))}-${since}`;
  const subject = `row-${deadlock.shelved}`;
  if (move.kind === "wake-holder") {
    return { session: move.holder, cause: "ready-row-unclaimable", subject, discriminator, prompt: deadlockWakeText(deadlock), causeKey: `${move.holder}/b4-deadlock/${discriminator}` };
  }
  const minutes = minutesSince(since, now);
  return { session: DEADLOCK_ESCALATION_SESSION, cause: "ready-row-unclaimable", subject, discriminator: `${discriminator}-escalated`,
    prompt: deadlockEscalationText(deadlock, { woke: move.woke, minutes }), causeKey: `${DEADLOCK_ESCALATION_SESSION}/b4-deadlock/${discriminator}-escalated` };
}
