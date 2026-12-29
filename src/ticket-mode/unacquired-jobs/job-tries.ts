/**
 * module: the board's reruns are counted for each JOB of a run, not for the run (HEY-556): a job that got its machine starts its count again. PURE.
 */
import type { CiJob } from "../../plugins/contracts/code-host.ts";
import type { JobCounts, UnacquiredRecord } from "./store.types.ts";

/** Whether a job got its machine, by its `status` and `conclusion`. The host says `notAcquired` only of a job that ended cancelled or failed, and a job's time limit runs only once it has started, so `timed_out` needs no fact. */
const hasMachine = ({ status, conclusion, notAcquired }: CiJob): boolean =>
  status === "in_progress" || conclusion === "success" || conclusion === "timed_out" || (conclusion === "failure" && notAcquired === false);

/** The names of the jobs of `jobList` that got their machine. */
export const jobsWithMachine = (jobList: readonly CiJob[]): string[] => jobList.filter(hasMachine).map(({ name }) => name);

/** The reruns made for each job by `record`. One written by the release before has no count by job: each job it names has had the run's. */
export const triesByJob = (record: UnacquiredRecord | undefined): JobCounts =>
  record?.jobTries ?? Object.fromEntries(record === undefined ? [] : record.jobs.map((name) => [name, record.tries]));

const highest = (counts: JobCounts, names: readonly string[]): number => Math.max(0, ...names.map((name) => counts[name] ?? 0));

/**
 * The counts of `record` once a run is read with the jobs `jobList`, of which `unacquired` are named: `tries` is the highest among those, and stays what it was while there is none.
 * @param record what is kept of the run
 * @param jobList the run's jobs
 * @param unacquired the names of the jobs no runner took
 */
export function triesAfter(record: UnacquiredRecord | undefined, jobList: readonly CiJob[], unacquired: readonly string[]): Pick<Required<UnacquiredRecord>, "jobTries" | "tries"> {
  const started = new Set(jobsWithMachine(jobList).filter((name) => !unacquired.includes(name)));
  const jobTries = Object.fromEntries(Object.entries(triesByJob(record)).filter(([name]) => !started.has(name)));
  return { jobTries, tries: unacquired.length === 0 ? record?.tries ?? 0 : highest(jobTries, unacquired) };
}

/** The counts of `record` once one more rerun is asked for the jobs it names. */
export function triesAsked(record: UnacquiredRecord): Pick<Required<UnacquiredRecord>, "jobTries" | "tries"> {
  const counts = triesByJob(record);
  const jobTries = { ...counts, ...Object.fromEntries(record.jobs.map((name) => [name, (counts[name] ?? 0) + 1])) };
  return { jobTries, tries: highest(jobTries, record.jobs) };
}
