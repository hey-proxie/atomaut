import type { ViewEntry } from "../../src/ticket-mode/board-view/view-types-and-filters.ts";

/** What the wait check reads: a queue file with its runs under `entries`, or the runs themselves. */
export type WaitStateInput = ViewEntry[] | { entries?: ViewEntry[] };

/** Where the wait check reads from: a named file, else standard input. */
export type TextReader = (from: string | number) => string;
