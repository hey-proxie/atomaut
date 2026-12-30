/**
 * The types of `store-copy.ts`.
 */

/** How much of the store a run ingests: `light` for the quick pass, `hourly` for the clock's own run. */
export type Mode = "light" | "hourly";
