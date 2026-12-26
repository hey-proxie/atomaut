import type { Agent } from "../claims/idle-claimant.types.ts";

/** The verdict a reviewer wrote: convinced, or not. */
export type Verdict = "convinced" | "not-convinced";

/** One verdict block a pane shows, as the record keeps it: who wrote it, for which pull request and head, and the word, and the time it was first seen. */
export type WrittenVerdict = { session: string; pr: number; head: string; verdict: Verdict; seenAt: number };

/** The record of written verdicts, keyed by reviewer and head. */
export type VerdictLedger = Record<string, WrittenVerdict>;

/** What GitHub says of one pull request, or `null` when the read was refused. */
export type PullRead = { open: boolean; head: string; comments: any[]; reviews: any[] } | null;

/** Reads one pull request, by its number. */
export type PullOf = (pr: number) => PullRead;

/** Runs one `gh` command: the arguments in, the output out. */
export type RunCommand = (arguments_: string[]) => string;

/** The session and head a verdict is keyed by. */
export type LedgerKeyInput = { session: string; head: string };

/** The verdicts written this tick, the record's directory, and the time. */
export type WrittenVerdictsRecord = { dir: string; written: Omit<WrittenVerdict, "seenAt">[]; now: number; };

/** Whether the flag is on, the record's directory, and the pull request reader. */
export type VerdictUndeliveredInput = { on: boolean; dir: string; pull: PullOf };

/** The record's directory and the pull request reader. */
export type DirectoryPull = { dir: string; pull: PullOf };

/** The record and the pull request reader it names pull requests through. */
export type PullsNamedInput = { ledger: VerdictLedger; pull: PullOf };

/** The record that is kept, and the numbers of the pull requests whose verdict is not delivered, or `null` when it could not be read. */
export type ReconcileResult = { ledger: VerdictLedger; undelivered: number[] | null };

/** Whether the flag is on, the open pull requests, the agents, and the owner of each pull request. */
export type ConflictingIdleInput = { on: boolean; prs: any[] | null; agents: Agent[] | null; ownerOf: OwnerOfPr };

/** The open pull requests, the agents, and the owner of each pull request. */
export type ConflictingPrsInput = { prs: any[]; agents: Agent[] | null; ownerOf: OwnerOfPr };

/** Names the session that owns a pull request, or `null` when none does. */
export type OwnerOfPr = (pr: any) => { session: string | null };

/** The record being kept, the undelivered numbers so far, and the one verdict to keep. */
export type KeepUndeliveredInput = { kept: VerdictLedger; undelivered: number[]; key: string; written: WrittenVerdict };
