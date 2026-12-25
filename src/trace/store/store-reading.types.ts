import type { TraceEvent } from "./event-types.ts";

/** An open store file: its file, its events, and the position of each id among them. */
export type OpenedStore = { path: string; events: TraceEvent[]; at: Map<string, number>; };

/** What `readStoreLight` gives back: the events, and the ids it only parsed for their ids. */
export type LightRead = { events: TraceEvent[]; unparsed: Set<string>; };

/** The last copy of each id a light read has kept, and the ids it only parsed for their ids. */
export type LightLines = { last: Map<string, TraceEvent>; unparsed: Set<string>; };

/** Takes one line of a store file, as bytes, and whether a newline ended it. */
export type LineTaker = (line: Buffer, isTerminated: boolean) => void;

/** Where a line that was read starts, and the descriptor it was read from. */
export type LineAt = { fd: number; offset: number; };

/** Takes one line of a store file together with where it starts, and whether a newline ended it. */
export type PlacedLineTaker = (line: Buffer, isTerminated: boolean, at: LineAt) => void;

/** How a read of the lines of a file goes: how much it reads at a time, and from which byte. */
export type LineReading = { chunkBytes?: number; from?: number | null; };

/** `ids` maps each id found on more than one line to the number of lines it is on; `extra` is the lines past the first of each, which is what `compact-store` removes. */
export type Duplicates = { lines: number; distinct: number; extra: number; ids: Map<string, number>; };

/** The copies of each id a scan has counted so far, and how many bytes each chunk it reads holds. */
export type IdCountScan = { copies: Map<string, number>; chunkBytes: number; };

/** Reads the events of a store file. */
export type StoreReader = (path: string) => TraceEvent[];
