import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** Why this pass is a restart: the host booted, herdr's service started again, or this instance started. */
export type Restart = "boot" | "herdr" | "instance";

/** What a pass reads: which restart it comes after, or none, the runs a restart still owes a resume (HEY-357) and the reviewer look it still owes (HEY-382), this pass's included even when the record could not be written. */
export type RestartRead = Readonly<{ restart: Restart | null; owed: OwedRuns; reviewers?: OwedRun }>;

/** One owed run, or the owed reviewer look: the restart that owes it, and when the board read it. */
export type OwedRun = Readonly<{ restart: "boot" | "herdr"; at: number }>;

/** The owed runs, by ticket key. */
export type OwedRuns = Readonly<Record<string, OwedRun>>;

/** What a run is judged by a restart: the restart that owes it, and the owed look when one does. */
export type RunJudgement = Readonly<{ restart: Restart; owed?: OwedRun }>;

/** What owedAfter reads of a pass: its restart, the queue's entries and the clock. */
export type OwedAfterRead = Readonly<{ restart: Restart | null; entries: readonly Entry[]; at: number }>;
