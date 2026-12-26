import type { Descent, FilingLedger } from "../ledger.types.ts";

/** A root's parked tickets that wait: how many generations deep they go, their keys (oldest first), the newest one's title and since when the oldest has waited. */
export type Chain = Readonly<{ root: string; generations: number; keys: readonly string[]; newest: string; since: number }>;

/** The parked tickets that still wait, oldest first, each with its ledger record. */
export type Waiting = readonly (readonly [string, Descent])[];

/** What retiring reads: the ledger, the keys that are or have been on the board, the time, and the tracker's state types when it has them. */
export type RetireReads = Readonly<{ ledger: FilingLedger; onBoard: ReadonlySet<string>; now: number; stateTypes?: (keys: readonly string[]) => Promise<ReadonlyMap<string, string>> }>;

/** A queued run as far as telling a finding reads it. */
export type Queued = Readonly<{ ticket: Readonly<{ key: string; title: string; description: string }> }>;
