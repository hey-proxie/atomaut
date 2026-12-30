/** The host's cores and memory for break-check: taken from `atomaut budget run`, which starts break-check again with them. */
import { fileURLToPath } from "node:url";

import { startUnderBudget } from "../../suite-slots/leased-start.ts";
import type { Granted } from "../../suite-slots/leased-start.types.ts";
import { BREAK_CHECK_LEASE } from "../../ticket-mode/jobserver/booking/lease-parts.ts";
import { BYTES_PER_GB } from "../../ticket-mode/jobserver/budget.ts";
import { CORES_ENV, JOBS_ENV, MEMORY_ENV } from "../../ticket-mode/jobserver/budget-arguments.ts";
import type { CopyShare, Wanted } from "./held-cores.types.ts";

const MOST_JOBS = 4;
/** What one run is booked at: a run of the tests peaks near 1.5 GB at most, far under its limit, which only a fault reaches. */
const NEEDED_BYTES = 1.5 * BYTES_PER_GB;
/** Where the part that `budget run` started writes that it has its share and its suite slot. */
export const MARKER_ENV = "ATOMAUT_BREAK_CHECK_GRANTED";

/** The cores `environment` says are held: those a wide run started with, else the jobs of its share, and one with none. PURE. */
export const heldJobs = (environment: NodeJS.ProcessEnv): number => Number(environment[CORES_ENV] ?? environment[JOBS_ENV] ?? 1);

/** What Python 3.13 and later answers `os.cpu_count()` with. */
const PYTHON_CPUS_ENV = "PYTHON_CPU_COUNT";

/** The share of each of `copies` runs that are under way at once, of the cores `environment` says break-check holds (one with no share), so that the quotas add up to no more than what is held. PURE. */
export const copyShare = (environment: NodeJS.ProcessEnv, copies: number): CopyShare => shareOfQuota(environment, Math.floor((100 * heldJobs(environment)) / copies));

/** The share of a copy held to `quotaPercent` of one core: the CPU quota of its scope, and what it is told. A `PYTHON_CPU_COUNT` the caller set, not the one `budget run` did in `environment`, is left as it is. PURE. */
export function shareOfQuota(environment: NodeJS.ProcessEnv, quotaPercent: number): CopyShare {
  const jobs = String(Math.max(1, Math.floor(quotaPercent / 100)));
  const python = environment[PYTHON_CPUS_ENV];
  const isOurs = python === undefined || python === environment[JOBS_ENV];
  return { quotaPercent, told: { [JOBS_ENV]: jobs, ...(isOurs && { [PYTHON_CPUS_ENV]: jobs }) } };
}

const neededBytes = (memoryBytes: number): number => Math.min(memoryBytes, NEEDED_BYTES);

/**
 * The runs at once a share allows: its jobs, but no more than its memory holds of what each needs, and at least one. With no share, one. PURE.
 * @param environment what `budget run` set
 * @param memoryBytes the memory limit of one run
 * @param most the most runs at once that are asked for
 */
export function jobsFor(environment: NodeJS.ProcessEnv, memoryBytes: number, most: number = MOST_JOBS): number {
  const jobs = heldJobs(environment);
  const fits = environment[MEMORY_ENV] === undefined ? jobs : Math.floor(Number(environment[MEMORY_ENV]) / neededBytes(memoryBytes));
  return Math.max(1, Math.min(jobs, fits, most));
}

/** Start `break-check` with `argv` again under `atomaut budget run`, for `most` runs at once limited to `memoryBytes` each, waiting at most `waitMs` for the share. */
export function underBudget(argv: readonly string[], { memoryBytes, most }: Wanted, waitMs: number): Promise<Granted> {
  return startUnderBudget(budgetArguments(memoryBytes, [process.execPath, binPath(), "break-check", ...argv], most), { markerEnv: MARKER_ENV, waitMs });
}

/** The `budget run` that starts `command` again with room for what `most` runs limited to `memoryBytes` need. PURE. */
export const budgetArguments = (memoryBytes: number, command: readonly string[], most: number = MOST_JOBS): string[] =>
  ["budget", "run", `--name=${BREAK_CHECK_LEASE}`, "--elastic", "--own-jobs", `--jobs=${most}`, "--min-jobs=1", `--memory=${neededBytes(memoryBytes) * most}`, "--", ...command];

const binPath = (): string => fileURLToPath(new URL("../../bin.ts", import.meta.url));
