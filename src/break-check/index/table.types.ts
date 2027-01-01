/** The shapes of what a check prints of its outcomes. */
import type { Outcome } from "../index.types.ts";
import type { Unrun } from "./verdict.types.ts";

/** The words of each kind of outcome, or null for one that gets no row. */
export type ResultWords = Readonly<{ [Kind in Outcome["kind"]]: (outcome: Extract<Outcome, { kind: Kind }>, memoryBytes: number) => string | null }>;

/** The tests skipped that might have said whether a fault is caught: one with it (`isSkipped`), and those without it too. */
export type Skipping = Readonly<{ isSkipped: boolean; already: Unrun }>;

export type ResultOf = (outcome: Outcome, memoryBytes: number) => string | null;

/** How far a stopped run got, and whether its command has `--fresh`. */
export type StoppedAt = Readonly<{ done: number; total: number; isFresh: boolean }>;
