import type { Entry } from "./simulator.types.ts";

/** The log's entries of the kind `K`. */
export type EntryOf<K extends Entry["kind"]> = Extract<Entry, { kind: K }>;
