import type { Decision, ItemRef } from "../../ticket-port/port.ts";
import type { StateChange } from "../../ticket-port/port.types.ts";

/** The options of the fake port: which row changes fail, and whether comments fail. */
export type FakePortOptions = { failChange?: number[]; failComment?: boolean };
/** A state change the fake port was asked to make, on the row it was asked for. */
export type ChangedRow = { ref: ItemRef; change: StateChange; };
/** A decision the fake port was asked to write, on the row it was asked for. */
export type WrittenDecision = { ref: ItemRef; decision: Decision; };
/** An order, reduced to its cause key and the prompt it carries. */
export type KeyedOrder = { causeKey: string; prompt: string; };
