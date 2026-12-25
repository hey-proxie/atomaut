import type { appendFileSync } from "node:fs";

/** Where an order's ledger lines are written: the append function and the report, each replaced by a test. */
export type LedgerIo = { append?: typeof appendFileSync; report?: (line: string) => void };

/** One order that went straight to a seat, as {@link recordDirectDelivery} records it. */
export type DirectDeliveryOrder = { label: string; text: string; sender: string | null; cleared: boolean; decision?: boolean; live?: boolean; now?: number; };

/** The line a direct delivery appends: the file it goes to and the record itself. */
export type DirectAppend = { label: string; path: string; line: object; };

/** One order that was queued or delivered, as {@link recordOrder} records it in the failure ledger. */
export type RecordedOrder = { label: string; text: string; sender: string | null; now: number; io: LedgerIo };
