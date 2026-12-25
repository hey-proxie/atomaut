/**
 * The types of `index-queries.ts`: the rows the index answers with, and the entries of the events it finds.
 */
import type { Location } from "./index.types.ts";

/** A row of the index: where an event is, with what a wake's evidence is compared on. */
export type IndexEntry = Location & { id: string; at: number; owner: string | null; };

/** A wake, the next wake of its session, and the turns of the wake, as the index holds them. */
export type WakeEntries = { wake: IndexEntry; next: IndexEntry | undefined; turns: IndexEntry[]; };

/** Where an event is, with the session that owns it (null when none does). */
export type OwnedLocation = Location & { owner: string | null; };

/** A row of `calls_per_hour`: the calls one account made in one hour. */
export type CallsPerHourRow = { hour: string; account: string; calls: number; };

/** A row that holds only the id of an event. */
export type IdRow = { id: string; };

/** A span of time, from the first time counted to the last one. */
export type TimeSpan = { from: number; to: number; };

/** A row of `asked`: the evidence a wake was last ruled on. */
export type AskedRow = { evidence: string; };
