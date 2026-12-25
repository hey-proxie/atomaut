/** A pull request whose changed files are compared, with the files that count (changesets and acceptance files left out). */
export type Compared = { pr: any, files: Set<string> };
/** Two pull requests that share files: the one ahead in the sequence, and the files they share, sorted. */
export type Overlap = { ahead: Compared, shared: string[] };
/** Writes one diagnostic line. */
export type OrderSay = (line: string) => void;
/** The one choice the shared-file pass makes: whether the re-check flag is on. */
export type RecheckFlag = { recheck: boolean };
/** The options of the shared-file pass: where a left-out pull request is said, and whether the re-check flag is on. */
export type SharedFileOrdersOptions = { say?: OrderSay; recheck?: boolean };
/** The flags a pull request's order text depends on: the re-check flag, and whether GitHub reports the pull request `DIRTY`. */
export type WhatItSaysOptions = { recheck: boolean; dirty: boolean };
/** Who a pull request's owner is, by the source the owner was read from. */
export type OwnerFlags = { unowned: boolean; byBot: boolean; byChairman: boolean; ownerGone: boolean };
/** One shared-file order, as the gate's tick offers it to a session. */
export type SharedFileOrder = {
    session: string; fallback?: string; fallbackOnlyIfAbsent?: boolean; fallbackPrompt?: string; cause: string; subject: string;
    discriminator: string; prompt: string; causeKey: string;
};
