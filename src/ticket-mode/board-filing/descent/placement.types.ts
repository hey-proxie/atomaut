import type { LineReads } from "./line.types.ts";
import type { Text } from "./subject.types.ts";

/** A ticket as placing reads it. */
export type ReadTicket = Readonly<{ title: string; description: string }>;

/** What placing reads: the ledger's lines, and the tracker's tickets. */
export type PlacementReads = Readonly<{ descent: LineReads["descent"]; read: (key: string) => Promise<ReadTicket | null> }>;

/** A finding to place: its words, the run that found it, whether it keeps today's way, and whether a person released it. */
export type Placed = Text & Readonly<{ runKey: string; exempt: boolean; released: boolean }>;

/** What a filed ticket is recorded with. */
export type Placement = Readonly<{ line: readonly string[]; parked: boolean; exempt: boolean }>;
