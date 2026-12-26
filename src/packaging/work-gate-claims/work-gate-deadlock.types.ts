import type { Shelved } from "../../blocking-impact.ts";

/** The options of the fake gate world: whether its record file refuses every write. */
export type WorldOptions = { unwritable?: boolean };

/** A comment the gate asked to be written on a row, as the test records it. */
export type SeenComment = { row: number; body: string; repo?: string };

/** A ledger line the gate recorded: its class and its reference. */
export type LedgerEntry = { classKey: string; ref: string };

/** The inputs of one tick: the moment it runs at and the shelved rows it may wake the holder for. */

export type TickOptions = { at: number; blocked?: Shelved[] };

/** A pull request's holder and what its row waits on, as the resolver is told. */
export type ResolverSpec = { waits: number[]; session?: string | null };
