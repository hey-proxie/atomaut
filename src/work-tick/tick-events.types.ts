/** The types of tick-events.ts. */
import type { HostConfig } from "../host/host-config.ts";
import type { Scope } from "../events/event-queue.ts";
import type { ReadResult } from "../events/event-queue.types.ts";
import type { TickEvents } from "../ticks/tick-snapshot.types.ts";

/** What the event queue says this tick: the events and the repositories changed, the say line, the cursor's ack, and the scopes. */
export type EventsTick = { events: TickEvents; say: string; ack: () => string | null; scopes: Scope[] | null; };

/** What the tick read of the event queue: the host, its repositories and the time, the read, the cursor, and the receiver's heartbeat age. */
export type EventsReading = { host: HostConfig; repos: string[]; nowMs: number; read: ReadResult; cursorPath: string; age: number | null; reconcileEverySeconds: number; };

/** What the tick knows: the host, its repositories and the time. */
export type EventsTickInput = { host: HostConfig; repos: string[]; nowMs: number; };

/** The paths of the event queue and its cursor. */
export type QueuePaths = { queuePath: string; cursorPath: string; };

/** A queue that could not be read, and why. */
export type QueueFailure = { failure: string };

/** The inputs of an unreadable queue's tick: the reconcile interval, and why the queue could not be read. */
export type UnreadableQueueInput = { reconcileEverySeconds: number; failure: string; };
