/**
 * The queue file of a route, and an order read back from it: a queue that said it wrote and did not is treated as a refusal.
 */

import type { Delivery, QueuePort, Route, SentRoute } from "../converse.types.ts";

/** The id of the entry for the `delivery` of `recipient` and `text`, read back from `queuePort`'s queue file on `route`; null when it is not there */
export function verifiedEntry(queuePort: QueuePort, { recipient, text }: Delivery, route: SentRoute): string | null {
  const id = queuePort.handoffId(recipient, queuePort.attributed(text, route.sender));
  return queuePort.readHandoffs(pathOf(queuePort, route)).some((entry) => entry.id === id && entry.session === recipient) ? id : null;
}

export function pathOf(queuePort: QueuePort, { queuePath }: Route): string {
  const path = queuePath ?? queuePort.defaultQueuePath?.();
  if (path === undefined) throw new Error("converse: no queue path was given and the queue port names none");
  return path;
}
