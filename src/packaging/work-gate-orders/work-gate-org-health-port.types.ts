import type { Decision, ItemRef } from "../../ticket-port/port.ts";

/** The options of the fake port: whether its writes fail, as the tracker's do when it is down. */
export type FakePortOptions = { failWrites?: boolean };
/** A decision the fake port was asked to write, on the row it was asked for. */
export type PostedDecision = { ref: ItemRef; decision: Decision; };
