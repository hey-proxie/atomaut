import type { LogLine } from "./index.types.ts";
import type { boardTruthReading } from "./board-truth-and-access-readings.ts";

/** The board audit a reading is made from, as `boardTruthReading` takes it: `null` when the audit did not run. */
export type BoardTruthAuditInput = Parameters<typeof boardTruthReading>[0]["audit"];

/** The state the pair offers read and write: the canary's file, which holds the flag, and `BOARD_TRUTH_PAIRS_FILE`, both in the state directory. */
export type BoardTruthPairIo = { readCanary: () => string | null; readPairs: () => string | null; writePairs: (text: string) => void; };

/** One tick's board audit with findings, the tick's time, and the state its pairs are kept in. */
export type BoardTruthPairTick = { audit: NonNullable<BoardTruthAuditInput>; now: number; io: BoardTruthPairIo; };

/** A pair tick that also carries the log the pair step writes its failures to. */
export type BoardTruthPairTickWithLog = BoardTruthPairTick & { log: LogLine };

/** The inputs of `boardTruthPairOffers`: the tick's board audit, its time, the pair state, and where the log lines go. */
export type BoardTruthPairOffersInput = { audit: BoardTruthAuditInput; now: number; io: BoardTruthPairIo; log?: LogLine };

/** The fields of one pair's entry in the pairs file: how many times it was offered, and the clock it was last seen. */
export type BoardTruthPairEntryFields = { offers?: unknown; lastSeen?: unknown };
