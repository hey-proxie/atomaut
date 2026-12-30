/**
 * The listener asks every minute for what is queued for the liaison to be delivered.
 */

import { attemptAsync } from "../../lib/attempt.ts";
import { describeError } from "../ledger/ledger.ts";
import type { QueuedDelivery, QueuedRetry } from "../listen.types.ts";

/** How often the listener looks again for an order the liaison has not been given. */
const RETRY_QUEUED_MS = 60_000;

/**
 * Asks `conversation` every minute to deliver what is queued for the liaison, until `until` ends, and says a try that failed on `log`. Nothing else on the machine delivers it, so a message whose
 * first wait ended would otherwise lie in the queue until the next message came.
 */
export function retryQueuedEveryMinute(conversation: QueuedDelivery, { until, log }: QueuedRetry): void {
  const attempt = async (): Promise<void> => {
    const tried = await attemptAsync(() => conversation.deliverQueued());
    if (!tried.ok) log(`messaging:listen: the queue could not be tried again: ${describeError(tried.error)}`);
  };
  const timer = setInterval(() => void attempt(), RETRY_QUEUED_MS);
  until.addEventListener("abort", () => clearInterval(timer), { once: true });
}
