/** The verdict a reviewer wrote: convinced, or not. */
export type Verdict = "convinced" | "not-convinced";

/** One verdict block a pane shows, as the record keeps it: who wrote it, for which pull request and head, and the word, and the time it was first seen. */
export type WrittenVerdict = { session: string; pr: number; head: string; verdict: Verdict; seenAt: number };

/** The record of written verdicts, keyed by reviewer and head. */
export type VerdictLedger = Record<string, WrittenVerdict>;

/** The session and head a verdict is keyed by. */
export type LedgerKeyInput = { session: string; head: string };

/** The verdicts written this tick, the record's directory, and the time. */
export type WrittenVerdictsRecord = { dir: string; written: Omit<WrittenVerdict, "seenAt">[]; now: number; };

/** The record being kept, the undelivered numbers so far, and the one verdict to keep. */
export type KeepUndeliveredInput = { kept: VerdictLedger; undelivered: number[]; key: string; written: WrittenVerdict };
