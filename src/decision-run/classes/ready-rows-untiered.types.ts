import type { ItemRef } from "../../ticket-port/port.ts";
import type { TicketItem } from "../../ticket-port/port.types.ts";

/** What `buildQuestion` learned about an order, for `actionsFor`: the row it reads, whether the row is open, and whether its acceptance is a command. */
export type ReadyRowsReading = Readonly<{ ref: ItemRef | null; open: boolean; checkable: boolean }>;

/** Whether the row is open for a tier decision, and whether its acceptance is machine-checkable. */
export type ReadyRowsState = { open: boolean; checkable: boolean };

/** The row a question is asked about, with the state the question's text is built from. */
export type ReadyRowsQuestion = ReadyRowsState & { item: TicketItem | null };

/** The answer a run gives, before its shape is checked against what the class permits. */
export type ReadyRowsAnswer = { answer?: unknown; text?: unknown };

/** The inputs of the tier actions an answer makes: the answer, its reason, the row, and whether the row is checkable. */
export type TierActionCall = { chosen: string; reason: string; item: ItemRef; checkable: boolean };

/** A decision a test port records as posted: its kind and its text. */
export type PostedDecision = { kind: string; text: string };
