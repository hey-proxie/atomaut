import type { RefFact } from "../holds/wait-condition.types.ts";

/** A referenced item of a row: its repository and its number. */
export type ItemRef = { repo: string; number: number; };
/** Reads one referenced item's state, or gives `null` when it could not be read. */
export type ItemReader = (ref: ItemRef) => RefFact | null;
