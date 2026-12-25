import type { PoolContext } from "../pool/pool-context.ts";
import type { DownUnit, LastLine } from "./items.types.ts";
import type { UnitsDownSeams } from "./own-host.types.ts";
import type { HostLine } from "./store.types.ts";

/** A board, as the items of failed units read it: its settings, its clock and its deps. */
export type Board = Pick<PoolContext, "settings" | "now" | "deps">;

/** What a unit held when it was last read: its port, its holder and its process. */
export type Held = Pick<DownUnit, "port" | "holder" | "pid">;

/** What a board remembers between refreshes; a restart forgets it, and reads all again. */
export type Memory = {
  written?: Readonly<{ line: string; at: number }>;
  holders: Map<string, Readonly<{ held: Held; at: number }>>;
  lines: Map<string, LastLine>;
  logged: Set<string>;
};

/** A board, the machine it reads and what it remembers. */
export type Sweep = Readonly<{ ctx: Board; seams: UnitsDownSeams; memory: Memory }>;

/** Reads the last line of a unit's journal, or throws when it cannot. */
export type ReadLine = () => Promise<string>;

/** A line another host wrote to the log store, with the store it was read from. */
export type HeardLine = HostLine & Readonly<{ logs: string }>;
