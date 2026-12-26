import type { RedeliveredCause } from "../index.types.ts";

/** A class entry, identified by its id. */
export type ClassIdentity = { id: string; };

/** A class's causes, as the report lists them. */
export type ClassCauses = { causes: RedeliveredCause[]; };

/** A cause's median gap, as the table prints it. */
export type CauseMedianGap = { medianGapMs: any; };

/** A cause's dollars and whether they are a floor. */
export type CauseDollars = { dollars: any; floor: any; };

/** A cause's repeat count. */
export type CauseRepeatCount = { count: any; };
