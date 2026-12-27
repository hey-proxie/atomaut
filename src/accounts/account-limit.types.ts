import type { AccountLimit, AccountLimits } from "./account-limit-record.types.ts";

/** One line per entering or leaving: the record the chairman's line is written from. */
export type LimitEvent = { kind: "enter" | "leave"; account: string; at: number; limitedUntil: number; seenOn: string; text: string; line: string; };

/** Receives one line that is said. */
export type LineSay = (line: string) => void;

/** What one tick is given: what it says, and the state directory and home directory it reads and writes. */
export type AccountLimitTick = { say: LineSay; dir?: string; account?: string; };

/** The options of the transition: the instant it is judged at, and the account it is judged for. */
export type NextLimitOptions = { now: number; account?: string; };

/** The result of the transition: the record to hold, and the entering or leaving lines said about it. */
export type LimitStep = { next: AccountLimit | undefined; events: LimitEvent[]; };

/** What a tick writes: the record file, the whole record it holds, the account, and the pause to hold for that account. */
export type AccountLimitWrite = { path: string; limits: AccountLimits | null; account: string; next: AccountLimit | undefined; };

/** The body a test runs with a fresh state directory, given that directory's path. */
export type StateDirectoryBody = (directory: string) => void;
