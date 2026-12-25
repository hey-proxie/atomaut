// @ts-check
import type { WriterRun } from "./queue-entries-and-outcomes.ts";
import type { TicketWriterRun } from "./writer-modes.types.ts";

/**
 * Whether a writer run is a person's request for tickets, and not one of the board's own check runs. PURE.
 * @param run the writer run whose mode is tested
 */
export const isTicketWriter = (run: WriterRun): run is TicketWriterRun => run.mode === "quick" || run.mode === "grill";
