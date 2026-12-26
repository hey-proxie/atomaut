import type { ItemRef } from "../ticket-port/port.ts";
import type { StateChange } from "../ticket-port/port.types.ts";

/** One state change the test records against a tracker item. */
export type RecordedChange = { ref: ItemRef; change: StateChange };
