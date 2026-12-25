import type { ItemRef } from "../../ticket-port/port.ts";

/** What `buildQuestion` learned about an order, for `actionsFor`: the row, whether it is a gap, the head the order names, and whether it can be promoted. */
export type UnclaimedReading = Readonly<{ ref: ItemRef | null; gap: boolean; head: string | null; promotable: boolean }>;

/** The state the reason a row cannot be promoted is said from. */
export type WhyState = { promotable: boolean; gap: boolean; head: string | null };

/** The answer a run gives, before its shape is checked against what the class permits. */
export type UnclaimedAnswer = { answer?: unknown; text?: unknown; openCheckHead?: unknown };

/** The inputs of a promote action: what the question learned about the row, the head the answer names, the row, and the answer's text. */
export type PromoteCall = { seen: UnclaimedReading; openCheckHead: unknown; item: ItemRef; text: string };
