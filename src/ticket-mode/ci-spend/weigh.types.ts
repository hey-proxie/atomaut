import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";

/** The kinds of runner a job runs on, as the weights tell them apart: `linux` is every other GitHub-hosted runner. */
export type RunnerOs = "linux" | "windows" | "macos" | "self-hosted";

/**
 * The jobs, minutes and weighted minutes of some work. The figure is the same for a public repository (which GitHub does not bill) and a private one, because it measures the mass of work a push starts.
 */
export type Spend = Readonly<{ jobs: number; minutes: number; weighted: number }>;

/** The work of a head, a run or a ticket: its pushes (distinct heads), its spend, and its spend by runner kind. */
export type CiTotals = Spend & Readonly<{ pushes: number; byOs: Readonly<Record<RunnerOs, Spend>> }>;

/** A head's work: the commit and its totals. A head is one push. */
export type HeadSpend = Readonly<{ head: string }> & Spend & Readonly<{ byOs: Readonly<Record<RunnerOs, Spend>> }>;

/** A test run written out: its jobs, and any other field of the run. */
export type RunFields = { jobs: BranchCiRun["jobs"] } & Partial<BranchCiRun>;
