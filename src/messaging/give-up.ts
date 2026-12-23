/**
 * Giving up a message that keeps failing (HEY-340). A release is news: after {@link RELEASE_GIVE_UP}'s failed sends, or that long unsent, it is not tried again.
 * No other kind has such a policy: an ask or an incident is never dropped.
 * @module
 */
import type { MessagingEvent } from "./event.ts";
import { STATUS, type KeyRecord } from "./ledger.ts";

export const RELEASE_GIVE_UP = Object.freeze({ failedTries: 20, afterMs: 24 * 3_600_000 });

type GiveUp = typeof RELEASE_GIVE_UP;
export type GiveUpPlan = { action: "give-up"; tries: number; error: string | null; };
type Abandonment = GiveUpPlan | { action: "none"; why: "abandoned"; };

/**
 * What to do about a message not yet delivered that its kind gives up: nothing once it was given up, give it up when it has failed or waited too long, and
 * `null` while it is still to be sent.
 * @param record what the ledger says about its key, if anything
 * @param kind the kind's policy
 * @param kind.holdDownMs how long a new episode waits, not read here
 * @param kind.giveUp when the kind is given up, if ever
 * @param nowMs the current time, in epoch milliseconds
 */
export function planAbandonment(record: KeyRecord | undefined, { giveUp: policy }: { holdDownMs: number; giveUp?: GiveUp; }, nowMs: number): Abandonment | null {
  if (record === undefined || policy === undefined) return null;
  return record.givenUp ? { action: "none", why: "abandoned" } : planIfSpent(record, policy, nowMs);
}

function planIfSpent({ failedTries, firstUnsentAt, lastError }: KeyRecord, policy: GiveUp, nowMs: number): GiveUpPlan | null {
  const isSpent = failedTries >= policy.failedTries || (firstUnsentAt !== null && nowMs - firstUnsentAt >= policy.afterMs);
  return isSpent ? { action: "give-up", tries: failedTries, error: lastError } : null;
}

/**
 * Say once that a message is not tried again, on the ledger and in the decision the caller prints.
 * @param effects the messenger's effects
 * @param effects.record writes one line to the delivery ledger
 * @param event the event given up
 * @param event.key its ledger key
 * @param plan how often it was tried
 * @param plan.tries the sends that failed
 * @param plan.error the last failure, or null when it was only deferred
 */
export function giveUp({ record }: { record: (fields: Record<string, unknown>) => unknown; }, { key }: MessagingEvent, { tries, error }: GiveUpPlan): { key: string; action: string; } {
  record({ key, status: STATUS.givenUp, kind: "given-up", tries, error });
  return { key, action: `given up after ${tries} failed tries${error === null ? "" : ` (${error})`}` };
}
