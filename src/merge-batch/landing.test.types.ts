import type { Entry, Scenario, Trial } from "./simulator.types.ts";

/** What the rule is asked about: the log, and what differs from the scenario the pair was tested in. */
export type Judged = Partial<Scenario> & Readonly<{ log?: readonly Entry[] }>;

/** A repeatable number below the one asked for. */
export type Random = (below: number) => number;

/** One seeded case: what happens, and where the queue is cut. */
export type Seeded = Readonly<{ scenario: Scenario; trial: Trial }>;

/** What the code host had at one minute: the base, and each approved head. */
export type Live = Readonly<{ base: string; head: (number: number) => string | null }>;

/** What a search over the seeds found wrong, and how many landings it saw. */
export type Searched = Readonly<{ found: readonly string[]; landings: number }>;
