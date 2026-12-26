/**
 * The types of `trace-index.ts` and `trace-index.test.ts`: the index of a store, the write transaction it runs in, and the work done with it.
 */
import type { TraceEvent } from "./event-types.ts";
import type { IndexDatabase, Location, StoreFile } from "./index.types.ts";
import type { Duplicates } from "./store-reading.types.ts";

/** What a batch did: the new ids, the stored copies it corrected, and the copies the store already held. */
export type Upserted = { added: number; superseded: number; skipped: number; };

/** The index and the store, inside one write transaction, with the index caught up to the file. */
export type IndexView = IndexDatabase & {
  /** the event whose line is at `location` */
  read: (location: Location) => TraceEvent;
};

/** The line a correction replaces: whose, and where it is. */
export type Intent = Location & { id: string; };

/** A line to append, and, for a correction, the line it replaces. */
export type Change = { line: string; corrects: Intent | null; };

/** The copies of one id beyond the first, as the index counts them. */
export type DuplicateCount = { id: string; extra: number; };

/** Work done with the index's view of the store, inside its write transaction. */
export type ViewWork<T> = (view: IndexView) => T;

/** Work done with the store's file open. */
export type StoreFileWork<T> = (store: StoreFile) => T;

/** Work done while the store is locked against the other writers. */
export type StoreWork<T> = () => T;

/** Work done with an open index. */
export type OpenedIndexWork<T> = (index: TraceIndex) => T;

/** The store through its index: its events are read and appended through the index, and the index is built again when it does not match the file. */
export type TraceIndex = {
  path: string;
  /** why the index was built again from the store while it has been open, or null */
  rebuilt: () => string | null;
  locked: <T>(work: ViewWork<T>) => T;
  has: (id: string) => boolean;
  upsert: (events: TraceEvent[]) => Upserted;
  duplicates: () => Pick<Duplicates, "ids" | "extra">;
  close: () => void;
  /** closes the index when the `using` that holds it ends */
  [Symbol.dispose]: () => void;
};

/** How an upsert writes: under the write transaction, and `persist` makes what was committed survive a power cut. */
export type Writer = { locked: TraceIndex["locked"]; persist: () => void; };

/** The store open for reading, and the half line of a killed writer that a reader must skip. */
export type BlankedLineCase = { fd: number; half: Buffer; };

/** How many times a test's index has been asked which wakes it was ruled on. */
export type AskedCount = { held: number; };
