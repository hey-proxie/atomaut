import type { ItemRef, StateChange } from "../ticket-port/port.ts";

/** One state change the test records against a tracker item. */
export type RecordedChange = { ref: ItemRef; change: StateChange };
