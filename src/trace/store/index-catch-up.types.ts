/**
 * The types of `index-catch-up.ts`: what the index keeps of an event, the lines it is caught up with, and the rows it reads.
 */
import type { TraceEvent } from "./event-types.ts";
import type { IndexDatabase, Location, StoreFile } from "./index.types.ts";

/** What the index keeps of an event, past its place: what it is looked up by, and whether it still waits. */
export type Keys = { kind: string | null; at: number | null; owner: string | null; wake: string | null; session: string | null; waiting: number; };

/** An event as the keys of the index read it: an API request also carries the source of its query. */
export type EventWithQuerySource = TraceEvent & { querySource?: string };

/** What one kind of event is looked up by, read from the event. */
export type KeysReader = (event: EventWithQuerySource) => Partial<Keys>;

/** An event's line: the event and where it is. */
export type Line = Location & { event: TraceEvent; };

/** The index being caught up, and the store it reads. */
export type Target = { index: IndexDatabase; store: StoreFile; };

/** Where an indexed line is, and the id of the event on it. */
export type IndexedLocation = Location & { id: string; };

/** The byte after the last line indexed, and the last of those lines. */
export type IndexedRange = { end: number; last: IndexedLocation | null; };

/** An event's place in the `events` table, which `about` names it by. */
export type Numbered = { rowid: number | bigint; event: TraceEvent; };

/** The rows or pull requests one event names, to keep in `about`. */
export type NamedSubject = { rowid: number | bigint; subject: "row" | "pr"; numbers: unknown[]; };

/** The line the index holds for an id, and the event's place in the table. */
export type HeldLine = Location & { rowid: number; };

/** The byte offset that an intent to correct an event's first line holds. */
export type CorrectionIntent = { offset: number; };

/** The value a row of the index's `meta` table holds. */
export type MetaRow = { value: string | number; };
