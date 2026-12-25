/** What the fake code host is seeded with: the compare diff by head, the pull request's commits, and the failing check names by commit. `refuseAll` refuses every one of those reads, as a 403 does. */
export type Seed = { diffs: Record<string, string>; commits: string[]; failing: Record<string, string[]>; calls: string[]; unreadable: boolean; refuseAll: boolean };

/** A pull request as the fake code host reads it: a plain record of the fields the gate reads. */
export type Pr = Record<string, unknown>;

/** A work order the gate decides, as these tests read it. */
export type Order = { cause: string, session: string, causeKey: string, prompt: string };

/** What a replayed wake ledger delivered: the orders written, the resets written, and the distinct cause keys. */
export type Delivery = { delivered: number, resets: number, keys: string[] };

/** One tick of a replayed sequence: the pull request, and the seed it is read through. */
export type TickStep = { pr: Pr, seed: Seed };

/** One tick written to the wake ledger, with the files it reads and writes. */
export type LedgerStep = { pull: Pr; seed: Seed; at: number; ledger: string; emitted: string };

/** Builds the seed for the commits a pull request holds at a tick. */
export type SeedFor = (commits: string[]) => Seed;

/** Options of the check-runs stand-in: the list each read is logged into, and whether every read is refused. */
export type ChecksOptions = { calls?: string[]; unreadable?: boolean };

/** Options of a dependency pull request refused by a review at an older head. */
export type DependabotOptions = { head: string; state?: string; word?: string; extra?: Pr };
