import type { BlockerClearedDrop } from "../../rows-blocker-cleared.types.ts";

/** The reads `blockerClearedReading` takes beyond the open rows: the open pull requests, when each blocker closed, and the claim-stall tick's facts. */
export type BlockerClearedSeams = { openPrs?: any[]; closings?: Map<number, number> | null; claimFacts?: import("../../claim-stall-tick/claim-row-readings.types.ts").ClaimFactsOfTick | null; };

/** The options of `blockerClearedReading`: the dates and the clock, and the reads beyond the rows. */
export type BlockerClearedOptions = BlockerClearedSeams & { today?: string; nowMs?: number; };

/** One `blocker-cleared` order: the session it goes to, its subject, the blockers that cleared, its prompt and its dedup key. */
export type BlockerClearedOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** What `blockerClearedReading` gives: its orders, the drops it made and every line it prints. */
export type BlockerClearedReadingResult = { orders: BlockerClearedOrder[]; drops: BlockerClearedDrop[]; log: string[]; };

/** The per-row readings `blockerClearedReading` hands to `clearedOutcomeFor`. */
export type ClearedSeams = { resumed: (row: any) => boolean; today: string; nowMs: number; closings: Map<number, number> | null; claimFacts?: import("../../claim-stall-tick/claim-row-readings.types.ts").ClaimFactsOfTick | null; };

/** What ONE row gives `blockerClearedReading`: the lines to print, the drop when the clearing is stale, the order when it is not. */
export type ClearedOutcome = { log: string[]; drop: BlockerClearedDrop | null; order: BlockerClearedOrder | null; };

/** The inputs of `blockerClearedOrderOf`: the row, its session, the blockers that cleared and the dedup key. */
export type BlockerClearedOrderInput = { row: any; session: string; cleared: number[]; causeKey: string; };
