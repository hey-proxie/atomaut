import type { ProposeDependencies } from "./propose.types.ts";
import type { PublishDependencies } from "./publish/publish.types.ts";
import type { RankInput } from "./rank.types.ts";

/** The board whose files are read: its state directory, and the host file its prices are in. */
export type Board = Readonly<{ stateDir: string; hostPath: string }>;

/** Names the board when a command needs it. */
export type BoardOf = () => Board;

export type Read = Readonly<{ input: RankInput; notRead: readonly string[] }>;

/** What `propose` runs with on a board. */
export type Proposing = (board: Board) => Promise<ProposeDependencies>;

/** What `improve` answers with, besides its words and its board. */
export type AnswerOptions = Readonly<{ now?: number; proposing?: Proposing; publishing?: Publishing }>;

/** What `publish` runs with on a board. */
export type Publishing = (board: Board) => Promise<PublishDependencies>;

/** What `--live` and `--max-usd` said. */
export type SpendWords = Readonly<{ isLive: boolean; asked: string | undefined }>;
