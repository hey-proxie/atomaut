import type { ItemRef } from "../../ticket-port/port.ts";
import type { TicketItem } from "../../ticket-port/port.types.ts";
import type { DecisionClass } from "../registry.types.ts";

/** The port a class reads rows through: the one its question is built with. */
export type ReadyQueuePort = Parameters<DecisionClass["buildQuestion"]>[1];

/** What `buildQuestion` learned about an order, for `actionsFor`: the port, the head the order names, whether the record issue was read, and the time asked. */
export type ReadyQueueReading = Readonly<{ port: ReadyQueuePort; head: string | null; anchored: boolean; nowMs: number }>;

/** The state a question's text and its allowed answers are built from. */
export type ReadyQueueState = { anchored: boolean; head: string | null };

/** The answer a run gives, before its shape is checked against what the class permits. */
export type ReadyQueueAnswer = { answer?: unknown; text?: unknown; rows?: unknown; openCheckHead?: unknown };

/** The inputs of the row actions an answer makes: the answer, its text, the rows it names, and the open-check head it gives. */
export type RowActionCall = { chosen: "none-promotable" | "promote"; text: string; rows: unknown; openCheckHead: unknown };

/** A row an answer names, read now and still shelved. */
export type ShelvedRow = { ref: ItemRef; item: TicketItem };

/** The rows a test port holds, by `scope#id`: the overrides for each, or `null` to make the row unreadable. */
export type ReadyQueueItems = Record<string, Partial<TicketItem> | null>;
