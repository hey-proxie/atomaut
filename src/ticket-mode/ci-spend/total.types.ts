import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";

/** Whether nothing reads a run's jobs any more. */
export type RunIsDone = (run: BranchCiRun) => boolean;

/** What the page shows of some CI: its pushes (distinct heads), jobs and weighted minutes. */
export type CiFigures = Readonly<{ pushes: number; jobs: number; weighted: number }>;

/** A counted run, of a ticket's total or of the CI ledger: its newest counted attempt, and when the last of its counted jobs started. */
export type CountedRun = Readonly<{ attempt: number; through: number }>;

/**
 * The counted runs of a ticket: each by its id, their commits, and the figures of all of them (`ticket`) and of those that belong to the run on the board that counts from `since` (`run`). `newer` is the weighted minutes of the jobs that started
 * after the time `since` in it, the last hold or the first full read: they are new to the next hold (`budget.ts`).
 */
export type CiTotal = Readonly<{ runs: Readonly<Record<string, CountedRun>>; heads: readonly string[]; since: number; newer: Readonly<{ since: number; weighted: number }>; ticket: CiFigures; run: CiFigures }>;
