import type { rows } from "../plugins/rows.ts";
import type { ClaimFactsOfTick } from "./claim-stall-tick/claim-row-readings.types.ts";

/** THE THREE REASONS A `blocker-cleared` ORDER IS DROPPED (#3451): the claim came after the clearing, the holder's own pull request, or a move since the clearing. */
export type BlockerClearedDropReason = "claimed-after-clearing" | "own-pull-request" | "moved-since-clearing";

/** A dropped `blocker-cleared` order: its key, the reason, and the time that decided it (`at` is the claim's, the pull request's open or merge, or the holder's newest move). */
export type BlockerClearedDrop = { causeKey: string, reason: BlockerClearedDropReason, at: number };

/** When each listed row closed. `closedNoLaterThan` is set only by `readRecentlyClosed` and only when its list is PROVEN ordered by `updatedAt`: every row ABSENT from the map then closed no later than it (#3706). A plain `Map` -- a test's, an old caller's -- carries none, and an absent blocker is then a read that was not made. */
export type Closings = Map<number, number> & { closedNoLaterThan?: number };

/** The rows `recentlyClosedRowsOf` lists, as the code host gives them. */
export type RecentlyClosedRows = ReturnType<ReturnType<typeof rows>["recentlyClosedRowsOf"]>;

/** The inputs of `staleClearing`: the row being ordered, its cleared blockers, the order's key, when each blocker closed, the claim-stall tick's read, and the clock. */
export type StaleClearingInput = {
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the claim-stall tick gives null when it evaluated no claim (tick.ts claimStallsWithFacts) and the other scopes leave it out, and the two print different lines.
  row: any; cleared: number[]; causeKey: string; closings: Closings | null; nowMs: number; claimFacts?: ClaimFactsOfTick | null;
};

/** What `staleClearing` decides for one row: the drop, or `null` to keep the order, and the lines to print. */
export type StaleClearingResult = { drop: BlockerClearedDrop | null; log: string[]; };

/** The inputs of the decision once every read it needs was made. */
export type ClearingDecisionInput = { row: any; cleared: number[]; causeKey: string; closings: Closings; claimFacts: ClaimFactsOfTick; nowMs: number; };

/** The newest closing of a row's blockers, and the bound that decided it when a listing's bound was the answer. */
export type NewestClosing = { at: number; boundedBy: { blocker: number; at: number; } | null; };

/** The inputs of the refusal check: the row and the reads it needs, each of which may have been refused. */
export type RefusedReadInput = { row: any; cleared: number[]; closings: Closings | null; claimFacts: ClaimFactsOfTick | null; };

/** Why a claim owes no `blocker-cleared` order: the reason, and the time that decided it. */
export type ClearedDecision = { reason: BlockerClearedDropReason; at: number; };

/** The options of the unclaimed-row asks: when each blocker closed, the clock, and the `origin/main` commit the gate read. */
export type UnclaimedAskOptions = { today?: string; closings?: Map<number, number>; now?: number; head?: string; };

/** One order to `product-manager` for an unclaimed row whose blockers have closed. */
export type UnclaimedOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The inputs of one ask: the row, what it cleared, when each blocker closed, the clock, and the head commit. */
export type AskOrderInput = { row: any; cleared: number[]; closings: Map<number, number> | null; now: number; head: string | undefined; };

/** The ask window a clearing is in: the suffix its key carries (`""` for the first ask, else `@<hours>h`). */
export type AskWindow = { suffix: string; };

/** An unclaimed row whose last declared blocker has closed, with the numbers that cleared. */
export type UnclaimedClearing = { row: any; cleared: number[]; };

/** The inputs of the askable check: the row, today's date, and the clock. */
export type AskableClearingInput = { row: any; today: string; nowMs: number; };

/** The inputs of one promotion order: the row, what it cleared, the re-ask suffix, and the head commit. */
export type PromotionOrderInput = { row: any; cleared: number[]; suffix?: string; head?: string; };

/** The inputs of the promotion prompt: the row, what it cleared, and the head commit. */
export type PromotionPromptInput = { row: any; cleared: number[]; head: string | undefined; };
