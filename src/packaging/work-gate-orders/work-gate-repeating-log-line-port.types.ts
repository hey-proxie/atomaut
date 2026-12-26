import type { Decision, ItemRef } from "../../ticket-port/port.ts";
import type { TicketItem } from "../../ticket-port/port.types.ts";

/** A row of the open list the cite lookup is given. */
export type Row = { number: number; title?: string; body?: string; repo?: string; };
/** What the fake tracker holds, by `scope#id`, as an item the test reads back. */
export type Held = Map<string, { item: Partial<TicketItem> & { title: string; body: string; }; }>;
/** The fields a test sets on a held item, over the defaults of a row that cites the line. */
export type ItemOptions = { title?: string; body?: string; state?: TicketItem["state"]; };
/** A held item in the shape the fake tracker stores it. */
export type HeldItem = { item: any; };
/** The lines one tick of the journal logs, given the line's number. */
export type LinesOfTick = (lineNumber: number) => string;
/** The lines of each tick of the journal, given the tick's index. */
export type LinesOfJournal = (index: number) => string[];
/** The options of one tick of the detector. */
export type TickOptions = { count?: number; lines?: LinesOfTick; rows: Row[]; held: Held; environment?: Record<string, string | undefined>; };
/** A decision the fake port was asked to write, on the row it was asked for. */
export type WrittenDecision = { ref: ItemRef; decision: Decision; };
