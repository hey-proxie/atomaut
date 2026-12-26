import type { OverdueCandidate } from "../../org-health/overdue-readings.types.ts";

/**
 * `moves` is the claim-stall tick's reading of every claimed row (`ClaimFactsOfTick.moves`; `null` when that tick evaluated none), `agents` herdr's own
 * workspace listing (`null` when herdr could not be asked).
 */
export type Holders = { moves: Map<number, ClaimMoves> | null, agents: { label: string, status: string; }[] | null, now: number };

/** A claimed row's or a holder's moves, as the claim-stall tick reads them. */
export type ClaimMoves = import("../claim-stall-tick.ts").ClaimMoves;

/** The inputs of `overdueFacts`: the pull requests, open rows, claimed rows' comments, the required checks, the clock and the holders. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- gh refuses the claimed rows comments as null (readClaimedRowComments, work-gate/reads.ts:300-306), and undefined is a caller that does not ask (the org-health.ts:98 contract)
export type OverdueFactsInput = { prsRead: any[] | null; openRowsRead: any[] | null; claimedComments?: any[] | null; required: string[] | null; now: number; holders?: Holders; };

/** The outcome clock's candidates, with the reads it could not make named. */
export type OverdueFacts = { items: OverdueCandidate[] | null; unread: string[]; };

/** The claimed rows as candidates, and the reasons a row's idle shape could not be told. */
export type ClaimedRowReadings = { items: OverdueCandidate[]; unknown: string[]; };

/** A claimed row's idle shape when its holder is idle on it: the reason it is named. */
export type IdleShapeReason = { reason: string; };

/** A claimed row's idle shape when the listing could not say whether its holder is idle. */
export type IdleShapeUnknown = { unknown: string; };

/** The clock the open pull requests are aged by. */
export type StalledPrClock = { now: number; };

/** The inputs of `holdersForClock`: the open rows, the claim facts, the clock and the herdr listing reader. */
export type HoldersForClockInput = {
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- null is claim-stall-tick saying none were evaluated (onFacts(null), work-gate/claim-stall-tick.ts:70 and :161), and undefined is a tick that never reported facts (work-gate/tick.ts:89; the outcome-clock test passes undefined as not asked)
  openRowsRead: any[] | null; claimFacts: import("../claim-stall-tick/claim-row-readings.types.ts").ClaimFactsOfTick | null | undefined; now: number;
  readHolderAgents: typeof import("../../agents/herdr-agents.ts").readAgents;
};

/** A claimed row's moves once it is in question for the idle shapes: its moves and when it last moved. */
export type UntouchedMoves = { moves: ClaimMoves; lastMove: number; };
