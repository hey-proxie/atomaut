import type { GhRun, LineSink } from "./index.types.ts";

/** A reader of a file's text, shaped like `readFileSync` for the two reads this detector makes. */
export type TextFileReader = (path: string, enc: "utf8") => string;

/** One order offered this tick: the session it is addressed to, and its cause when it has one. */
export type OfferedOrder = { session: string; cause?: string; };

/** One registered reviewer instance: when `wake.ts` started it, in epoch milliseconds. */
export type ReviewerInstance = { spawnedAt: number; };

/** The reviewer instances `wake.ts` started, by session name. */
export type ReviewerRegistry = Record<string, ReviewerInstance>;

/** A reviewer instance found failed to authenticate, with the signals that showed it. */
export type ReviewerFailure = { session: string; signals: string[]; };

/** One line of the refresh ledger as read back: its type, the refresh it names, and the session of a failure. */
export type LedgerEntry = { type: string; lastRefresh: string | null; session?: string; };

/** The inputs of the ledger lines for one tick. */
export type RefreshLedgerInput = { ledger: LedgerEntry[]; lastRefresh: number | null; live: string[]; failures: ReviewerFailure[]; now: number; };

/** The inputs of the ledger write for one tick: the state directory, what the tick read, and where a line of trouble goes. */
export type RefreshRecordInput = { dir: string; lastRefresh: number | null; live: string[]; failures: ReviewerFailure[]; now: number; log: LineSink; };

/** The inputs of the append: the ledger file, the lines to add, and where a line of trouble goes. */
export type LedgerAppendInput = { ledgerPath: string; lines: object[]; log: LineSink; };

/** The inputs of the refresh line: the ledger so far, the refresh's time, this tick's time, and the live sessions. */
export type RefreshLineInput = { ledger: LedgerEntry[]; iso: string; at: string; live: string[]; };

/** The inputs of the failure lines: the ledger so far, the failed instances, the refresh's time and this tick's time. */
export type FailureLinesInput = { ledger: LedgerEntry[]; failures: ReviewerFailure[]; iso: string; at: string; };

/** The options of one detector tick: the orders offered, and where the state, the credential and the pane reads come from. */
export type ReviewerAuthTickOptions = {
  orders: OfferedOrder[]; dir?: string; authFile?: string; now?: number; run?: GhRun; log?: LineSink;
};

/** A pane reader: the text of a session's pane, or `null` when it cannot be read. */
export type PaneReader = (session: string) => string | null;

/** The inputs of the failure check for every registered instance. */
export type ReviewerAuthFailuresInput = {
  instances: ReviewerRegistry; owing: Set<string>; lastRefresh: number | null; paneText: PaneReader; now: number; silenceMs?: number;
};

/** The incident order the detector sends to `ceo`. */
export type ReviewerAuthOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };
