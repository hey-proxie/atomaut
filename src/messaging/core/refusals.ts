/**
 * THE SENDS THE CORE REFUSES, each written to the ledger: an announcement that asks, an ask with no row, a kind with no audience.
 */

import type { Decision, Effects } from "../core.types.ts";
import { excerptOf, HALF, refusalEventOf } from "../ledger/audit.ts";
import { STATUS } from "../ledger/ledger.ts";
import { stateFingerprint } from "../watch/event.ts";
import type { MessagingEvent } from "../watch/event.types.ts";

/**
 * An announcement that asks is refused with the flag on (agent-org#1222), and the refusal names the remedy: an ask has a row and a record, an announcement has
 * neither. Written ONCE per held text and counted once in the failure ledger, under the kind the audit uses.
 */
/**
 * Refused by the audience guard, with the flag on.
 * @param effects the messenger's effects
 * @param effects.refusedBefore the held texts already refused, as key and state
 * @param effects.record writes one line to the delivery ledger
 * @param effects.onMisuse called with the refusal, for the failure ledger
 * @param event the announcement that asks
 */
export function refuseAsking({ refusedBefore, record, onMisuse }: Effects, event: MessagingEvent): Decision {
  const stateHash = stateFingerprint({ state: event.text });
  if (refusedBefore.has(`${event.key}\t${stateHash}`)) return { key: event.key, action: "duplicate" };
  refusedBefore.add(`${event.key}\t${stateHash}`);
  record({
    key: event.key, status: STATUS.invalid, misuse: HALF.question, stateHash, held: excerptOf(event.text),
    error: `announcement not sent: ${JSON.stringify(event.key)} asks the chairman something, and an announcement asks nothing. Put the ask on a row with needs:chairman and a BRIEF (#3409), so it has a row and a record to be ticked against.`,
  });
  onMisuse(refusalEventOf(event.key, event.text));
  return { key: event.key, action: "invalid" };
}

/**
 * A kind with no audience is refused, never defaulted: a default would put a message in the chairman's ask list or in a channel nobody answers, and the first sign would be a missing ask.
 * @param context the messenger's effects
 * @param event the event whose kind declares no audience
 */
export function refuseUndeclared(context: Effects, event: MessagingEvent): Decision {
  return refuse(context, event, `alert not sent: kind ${JSON.stringify(event.kind)} declares no audience (ask or announcement), and the sender never defaults one`);
}

/**
 * Refused BEFORE the rate limiter is asked: a kind that cannot be routed spends none of the hour's allowance.
 * @param effects the messenger's effects
 * @param effects.record writes one line to the delivery ledger
 * @param event the event refused
 * @param error why it is refused
 */
export function refuse({ record }: Effects, event: MessagingEvent, error: string): Decision {
  record({ key: event.key, status: STATUS.invalid, error });
  return { key: event.key, action: "invalid" };
}
