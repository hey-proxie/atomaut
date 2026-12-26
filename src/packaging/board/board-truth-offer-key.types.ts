import type { BoardTruthPairIo } from "../../org-health/board-truth-pairs.types.ts";

/** One standing disagreement on the board: a row whose state contradicts reality on one question. */
export type Finding = { question: string; number: number; field: string; detail: string; route: string; };

/** A pairs IO held in memory: the pairs text it last wrote, next to the BoardTruthPairIo methods. */
export type MemoryBoardTruthPairIo = BoardTruthPairIo & { pairs: string | null; };
