import type { Watch } from "./watch.types.ts";

/** What the file holds: each watch by its ticket's key. */
export type WatchesFile = Readonly<{ watches: Readonly<Record<string, Watch>> }>;

/** A change to the file: it is given the file as it is and returns the file it wants written. */
export type WatchesChange = (file: WatchesFile) => WatchesFile;

/** The parts of a parsed file that are checked before it is read as watches. */
export type ParsedWatchesFile = Readonly<{ watches?: unknown }>;

/** The parts of a parsed watch that are checked: its state. */
export type ParsedWatch = Readonly<{ state?: unknown }>;
