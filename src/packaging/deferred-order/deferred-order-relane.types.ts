import type { decide } from "../../work-gate/tick/tick-decisions-and-flags.ts";

/** A prompt the delivery sent: the session it went to and its text. */
export type PromptSent = { to: string; text: string };

/** A delivery the ledger recorded: the order's key and the session woken for it, when it was not the owner. */
export type RecordedDelivery = { key: string; recipient?: string };

/** The options of a ledger record: the session that was woken, when it was not the owner. */
export interface RecordOptions { recipient?: string }

/** A gate order as the gate declares it, with the action the gate takes on it when it is re-laneable. */
export type FlippableOrder = ReturnType<typeof decide>[number] & { mayRelane?: boolean; action?: { kind: string } };
