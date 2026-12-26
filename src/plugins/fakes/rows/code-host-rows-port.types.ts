import type { ItemRef } from "../../../ticket-port/port.ts";
import type { PortEvent } from "../../../ticket-port/port.types.ts";

/** Which events a subscriber asks for: the kinds of event, and the one item, when it names either. */
export type EventFilter = { kinds?: readonly string[]; ref?: ItemRef };

/** A subscriber of the fake port: the events its filter asks for, and the handler each one is given to. */
export type Subscriber = { filter: EventFilter; handler: (event: PortEvent) => void };
