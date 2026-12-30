import type { FileWait } from "../../../ticket-mode/board-view/file-holds/overlap-reserve.types.ts";
import type { ViewEntry } from "../../../ticket-mode/board-view/view-types-and-filters.ts";

/** A queued run and what it waits on by file. */
export type Held = Readonly<{ entry: ViewEntry; waits: readonly FileWait[] }>;

/** What the line says of what holds the most runs, and the call that acts on it. */
export type Cause = Readonly<{ words: string; act: string }>;
