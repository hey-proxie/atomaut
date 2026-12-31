import type { PoolContext } from "../pool/pool-context.ts";
import type { BoardMemory } from "./sweep.ts";

/** What the sweep reads through: the text `fleet status --json` prints (it THROWS when the client fails, and with {@link FleetClientAbsentError} when this host has none), and where a line is said. A test gives its own. */
export type FleetBoxReads = Readonly<{ fleetStatus: () => Promise<string>; say: (line: string) => void }>;

/** What one read is made with: the board, the reads, the board's memory, and the time the read began. */
export type Read = Readonly<{ context: PoolContext; reads: FleetBoxReads; memory: BoardMemory; at: number }>;

/** What the client answered: the text it printed, that this host has no client, or why the read failed. */
export type Answer = Readonly<{ text: string } | { absent: true } | { why: string }>;
