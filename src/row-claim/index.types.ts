import type { Tracker } from "./claim-runners-and-vocabulary.types.ts";

/** The trackers a project declares, as a claim reads them. */
export type TrackerDeclaration = { tracker: readonly Tracker[]; };

/** A claim's row: the key of the tracker it is in (empty for the first) and its number. */
export type ClaimIdentity = { key: string; number: number; };
