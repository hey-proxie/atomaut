/**
 * `moves` is the claim-stall tick's reading of every claimed row (`ClaimFactsOfTick.moves`; `null` when that tick evaluated none), `agents` herdr's own
 * workspace listing (`null` when herdr could not be asked).
 */
export type Holders = { moves: Map<number, ClaimMoves> | null, agents: { label: string, status: string; }[] | null, now: number };

/** A claimed row's or a holder's moves, as the claim-stall tick reads them. */
export type ClaimMoves = import("../claim-stall-tick/claim-row-readings.types.ts").ClaimMoves;

/** The inputs of `holdersForClock`: the open rows, the claim facts, the clock and the herdr listing reader. */
export type HoldersForClockInput = {
  openRowsRead: any[] | null; claimFacts: Pick<Holders, "moves"> | undefined; now: number;
  readHolderAgents: typeof import("../../agents/herdr-agents.ts").readAgents;
};

/** A claimed row's moves once it is in question for the idle shapes: its moves and when it last moved. */
export type UntouchedMoves = { moves: ClaimMoves; lastMove: number; };
