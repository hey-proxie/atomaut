import type { Decision, ItemRef } from "../../ticket-port/port.ts";

/** A pull request as the review-blocked tests build it: its fields by name. */
export type Pr = Record<string, unknown>;
/** The options of a refused pull request: its session label and the fields that override the defaults. */
export type RefusedOptions = { session?: string | null; over?: Pr };
/** The options of the fake port: whether every record throws, as a tracker that is down does. */
export type FakePortOptions = { refuse?: boolean };
/** A decision the fake port was asked to write, on the pull request it was asked for. */
export type WrittenDecision = { ref: ItemRef; decision: Decision; };
/** A decision the gate records on a pull request, as the test reads it back. */
export type RecordedDecision = { role: string; kind: string; text: string };
/** An order, reduced to its cause. */
export type CausedOrder = { cause: string };
/** An order, reduced to the session it is sent to. */
export type SessionOrder = { session: string };
