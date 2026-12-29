/** A refusal text this file can print: the pattern it is matched by, and the failure-ledger kind it is written under. */
export type RefusalText = { pattern: RegExp; kind: string; };

/** What a claim, dispatch or decline prints for a thrown error: the exit code and the text. */
export type FailureReport = { exitCode: number; text: string; };

/** Where a refusal is written in the failure ledger: the ledger file, and the time in milliseconds. */
export type RefusalLedgerWhere = { logPath?: string; now?: number; };

/** An error that may carry the writes it landed before it failed. */
export type LandedError = { landed?: unknown; };

/** A worker's conflict finding, as it is appended to the check log. */
export type ConflictEntry = { issueNumber: number; tracker?: string; recordedVerdict: object | null; found: string; };

/** Whether a `check` could reach the row's host, when it was asked: the exit code and output of the probe. */
export type CheckReachability = { code: number | null; output: string; };

/** A `check` verdict, as it is appended to the check log. */
export type CheckEntry = { issueNumber: number; tracker?: string; claimed: boolean; started: boolean; sessions: string[]; reachability: CheckReachability | null; };

/** A `check` line of the log: what `recordCheck` wrote, stamped with its time. */
export type LoggedCheck = CheckEntry & { kind: "check"; at: string };
