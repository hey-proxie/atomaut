import type { RankInput } from "./rank.types.ts";

/** The board whose files are read: its state directory, and the host file its prices are in. */
export type Board = Readonly<{ stateDir: string; hostPath: string }>;

export type Read = Readonly<{ input: RankInput; notRead: readonly string[] }>;
