/**
 * The types of `child-ingest.ts`.
 */

/** What one run took: its wall and CPU seconds, its peak memory in MB, and the bytes it wrote in MB. */
export type Figures = { wall: number; cpu: number; peakMb: number; writtenMb: number; };

/** What one child is asked: one run of one checkout's ingest over one copy of the store. */
export type Request = { checkout: string; action: "index" | "ingest"; storePath: string; inputs: Inputs; now: number; };

/** The files and settings one ingest reads from the snapshot: the transcript roots, the ledgers and logs, and the time it reads from. */
export type Inputs = { root: string; codexRoot: string; ledgerFile: string; ghLedgers: string[]; deferralLogs: string[]; promptLogs: string[]; servedLogs: string[]; rowRepo: string; since: number; };

/** The duplicate ids a run found, with how many more lines it found beyond them. */
export type Found = { duplicates: [string, number][]; extra: number; };

/** What a child answers: its figures and what it found. */
export type Answer = Figures & Found;
