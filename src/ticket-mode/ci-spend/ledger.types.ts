import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { CountedRun } from "./total.types.ts";
import type { RunnerOs, Spend } from "./weigh.types.ts";

/** One UTC day's work: its spend, in total and by runner kind, and the commits its runs were on. A head is one push. */
export type DayCi = Spend & Readonly<{ heads: readonly string[]; byOs: Readonly<Record<RunnerOs, Spend>> }>;

/** The ledger: the day it began to be kept, the day of each run counted lately by run id, what was counted of each by run id (`attempts`, which a file written before it was kept does not have), and each day's totals. */
export type CiLedger = Readonly<{ since: string; runs: Readonly<Record<string, string>>; attempts?: Readonly<Record<string, CountedRun>>; days: Readonly<Record<string, DayCi>> }>;

/** A week's work, `from` its Monday. */
export type WeekCi = Readonly<{ from: string; weighted: number; pushes: number; jobs: number }>;

/** The last two complete weeks, each null when the ledger was not kept for the whole of it, and the week so far. */
export type CiWeeks = Readonly<{ last: WeekCi | null; before: WeekCi | null; current: WeekCi }>;

/** What `/api/ci-weeks` answers: the weeks, or why the ledger cannot be read. */
export type CiWeeksView = CiWeeks | Readonly<{ unreadable: string }>;

/** A settled run, and the day it was created. */
export type Settled = Readonly<{ run: BranchCiRun; day: string }>;

/** The parts of a ledger that runs are counted into, while the next one is being made. */
export type Draft = Readonly<{ runs: Map<string, string>; attempts: Map<string, CountedRun>; days: Map<string, DayCi> }>;

/** Runs a test with the path of a ledger file it is given. */
export type InLedgerFile = (path: string) => Promise<void>;

/** The parts a parsed ledger must have: its runs and its days. */
export type LedgerParts = Record<string, unknown> & Readonly<{ runs: Record<string, unknown>; days: Record<string, unknown> }>;
