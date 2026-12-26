import type { Rec } from "../../ticket-mode/outcomes/jsonl-records.types.ts";

/** The last message of a thread: its window, its output, the tools it called and the command head of each `Bash` call, and whether only tool results followed it in the read */
export type Previous = { window: number; output: number; tools: string[]; commands: string[]; clean: boolean };

/** The row, pull request, repository and cause a transcript's owning wake holds, as the reader carries them across reads. */
export type CarryOwner = { at: number; id: string; row: number | null; pr: number | null; repo: string | null; rows?: number[]; prs?: number[]; cause: string | null; causeKey: string | null };

/** A tool call the reader has already paired, with the time it was made and its key. */
export type CarriedUse = { at: number; key: string };

/**
 * What the reader needs to resume in the MIDDLE of a conversation: the session's name, the wake in force at the offset (a turn takes its row from the wake before it, so without
 * this the first turn after the offset has `row: null`), the time of the last record (a turn's wall-clock runs from the record before it), and the ledger lines already paired.
 */
export type Carry = {
  session: string | null; owner: CarryOwner | null;
  lastAt: number | null; used: CarriedUse[]; previous?: { main: Previous | null; side: Previous | null };
  /** the last assistant record and the user records after it, bare: what times the call before a reply that a later read holds */
  sinceCall?: Rec[];
};

/** What the ingest has read of one transcript: the offset, its size, mtime and head hash at that read, and what it carries on. */
export type FileState = { offset: number; size: number; mtimeMs: number; headBytes: number; headHash: string; firstReadAt: number; settleAt: number | null; carry: Carry };

/**
 * Per transcript, the byte offset already read with its size, mtime and head hash at that read. `lastRekeyAt` is when a run last re-keyed the stored `gh` calls, which supersedes them and so rewrites the whole store; absent means never, so the next run does.
 */
export type IngestState = { version: number; firstRunAt: number; firstRunSince: number; storeBytes: number; files: Record<string, FileState>; lastRekeyAt?: number };

/** The state file's path, the store's path, and the run's time and window. */
export type LoadStateInput = { statePath: string; storePath: string; now: number; since: number; };

/** The state a run resumes from, and the reason it is empty when it is. */
export type LoadedState = { state: IngestState; coldStart: string | null; };

/** The time of a run and the first day it reports, for an empty state. */
export type EmptyStateInput = { now: number; since: number; };

/** A transcript's size and modification time. */
export type StatOf = { size: number; mtimeMs: number; };

/** What the ingest knows of a transcript, its stat, the time, and a check of its first bytes. */
export type PlanReadInput = { entry: FileState | undefined; stat: StatOf; now: number; headMatches: () => boolean; };

/** An event, as far as a test looks at its id. */
export type IdentifiedEvent = { id: string };

/** What to do with one transcript, and why when it is read again from zero. */
export type ReadPlan = { action: "skip" | "resume" | "from-zero"; reason: string | null; };
