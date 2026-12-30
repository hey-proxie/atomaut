/** The subscribers of an adapter and which events each is told of. */

import type { GithubTicketAdapter } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { EventFilter, PortEvent } from "../../../../src/ticket-port/port.types.ts";
import type { Subscriber } from "../adapter.types.ts";

export function subscriptions(): Pick<GithubTicketAdapter, "subscribe" | "publish"> {
  const subscribers = new Set<Subscriber>();
  return {
    subscribe(filter, handler) {
      const subscription = { filter, handler };
      subscribers.add(subscription);
      return () => { subscribers.delete(subscription); };
    },
    publish: (event) => emit(subscribers, event),
  };
}

/**
 * Hands `event` to each subscriber whose filter wants it. This is how what a tick read becomes a hint to subscribers.
 * @param subscribers the subscribers of the adapter
 * @param event the event that was published
 */
function emit(subscribers: Set<Subscriber>, event: PortEvent): void {
  for (const { filter, handler } of subscribers) if (isEventWanted(filter, event)) handler(event);
}

/** Whether a subscriber with `filter` is told of `event`: its kind is one the filter names, if it names any, and it is about the filter's item, if the filter names one. */
function isEventWanted(filter: EventFilter, event: PortEvent): boolean {
  if (filter.kinds !== undefined && !filter.kinds.includes(event.kind)) return false;
  return filter.ref === undefined || (filter.ref.tracker === event.ref.tracker && filter.ref.scope === event.ref.scope && filter.ref.id === event.ref.id);
}
