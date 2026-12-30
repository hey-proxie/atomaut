import type { BoardSignal } from "../../board-signals/store.ts";
import type { HeldEntry } from "./held.types.ts";
import type { FilingMarks } from "./marks.types.ts";

/** What a pass starts from: the person's marks, the ids they release, and the held filings of the last pass. */
export type Marked = Readonly<{ marks: FilingMarks; released: ReadonlySet<string>; lastHeld: readonly HeldEntry[] }>;

/** What a pass holds, to be written: the board's signals as it read them, and the `filing-held` signals and held filings it ends with. */
export type Held = Readonly<{ before: readonly BoardSignal[]; signals: readonly BoardSignal[]; entries: readonly HeldEntry[] }>;

/** A filing as the line that says it was found too names it: its title, and the run that found it. */
export type FoundFiling = Readonly<{ title: string; runKey: string | null }>;
