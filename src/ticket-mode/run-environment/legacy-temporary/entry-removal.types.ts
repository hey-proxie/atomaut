import type { LegacySweepState,Pass } from "../legacy-temporary.types.ts";

/** One legacy entry a pass takes: the pass, the name of the entry, and what the sweep keeps between passes. */
export type TakeOneOptions = { pass: Pass; name: string; state: LegacySweepState };

/** What one take of a list of names did: how many no longer stand under their names, and how many names it got through before the budget ran out. */
export type Taken = { gone: number; reached: number };
