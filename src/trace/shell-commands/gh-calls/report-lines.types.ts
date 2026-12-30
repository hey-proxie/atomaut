/**
 * The types of `report-lines.ts`.
 */

import type { TraceEvent } from "../../store.ts";
import type { CallTotals } from "./call-totals.types.ts";

/** The inputs of the calls summary of the held ledger lines: the events, and the lines held back. */
export type GhCallLinesInput = { events: TraceEvent[]; held?: CallTotals; };
