import type { BoardRow } from "./board-truth-shapes.types.ts";

/** The open rows that merged pull requests close: `settled` maps each row to the PR that closes it, `merging` lists the rows only a just-merged PR closes. */
export type MergedClosers = { settled: Map<number, number>; merging: BoardRow[]; };
