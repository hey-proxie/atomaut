// @ts-check
/**
 * Whether a pull request's red checks are the description's to mend, and how far that has come (HEY-369). PURE: the facts are handed in.
 *
 * `other` is every red the board handles as it always has, a fact it could not read included: it never says "nothing to do" on a guess. `unedited` is red on the description alone, with the check failed since the last edit;
 * `waiting` is edited since, with the rerun still to come; `not-rerun` is edited since, with no rerun started {@link BODY_RERUN_START_MS} after it could have.
 */
import type { CiJob, CiRun, FailingCheck, PullFeedback } from "../../plugins/contracts/code-host.ts";
import { runIdOf } from "../pr-state-machine/pr-state-machine.ts";
import type { BodyCheck, BodyChecks } from "./list.ts";

/** How long after the run's end, or a later edit, a rerun has to start. `pr-body-edit.yml` looks every 30 seconds; this leaves room for a slow runner. */
export const BODY_RERUN_START_MS = 5 * 60_000;

/** What the red checks of a head are, with the body `checks` that are to be named. */
export type BodyRed = Readonly<{ state: "other" }> | Readonly<{ state: "unedited" | "waiting" | "not-rerun"; checks: readonly BodyCheck[]; isFromFork?: true }>;

/** The red that is not the description's to mend. */
export const OTHER_RED: BodyRed = { state: "other" };

/** What {@link bodyRedOf} decides from: the list, the pull request's feedback, the run its failed checks are of, and the time (ms). */
export type BodyFacts = Readonly<{ list: BodyChecks; feedback: Pick<PullFeedback, "failures" | "failedAt" | "bodyEditedAt" | "fromFork">; run: CiRun; now: number }>;

/**
 * The one workflow run all of `failures` are jobs of, or null when there are none, one names no run, or they are of several.
 * @param failures the checks that fail
 */
export function soleRunOf(failures: readonly FailingCheck[]): number | null {
  const runs = new Set(failures.map(({ detailsUrl }) => (detailsUrl === null ? null : runIdOf(detailsUrl))));
  const [run = null] = runs;
  return runs.size === 1 ? run : null;
}

/**
 * Whether every one of `failures` is a body check's job or a follower's by name, which is asked before the run is read.
 * @param list the repository's body checks
 * @param failures the checks that fail
 */
export const namesOnlyListed = (list: BodyChecks, failures: readonly FailingCheck[]): boolean =>
  failures.every(({ name }) => list.follows.includes(name) || list.checks.some(({ job }) => job === name));

/** A failed job of the run, with the body check it is. */
type BodyJob = Readonly<{ job: CiJob; check: BodyCheck }>;

/**
 * What the red checks of a head are.
 * @param facts the list, the feedback, the run and the time
 */
export function bodyRedOf(facts: BodyFacts): BodyRed {
  const { list, feedback, run } = facts;
  if (feedback.bodyEditedAt === undefined || !namesOnlyListed(list, feedback.failures)) return OTHER_RED;
  const jobs = bodyJobsOf(list, run.jobList ?? []);
  if (jobs === null) return OTHER_RED;
  if (jobs.length === 0) return feedback.fromFork !== true && isRerunUnderWay(facts) ? { state: "waiting", checks: [] } : OTHER_RED;
  const red = editedRedOf(facts, jobs, feedback.bodyEditedAt);
  return feedback.fromFork === true ? ofFork(red) : red;
}

/** The `red` of a pull request from a fork, which `pr-body-edit.yml` does not rerun: once edited there is no rerun to wait for. */
function ofFork(red: BodyRed): BodyRed {
  if (red.state === "other") return red;
  return { ...red, state: red.state === "waiting" ? "not-rerun" : red.state, isFromFork: true };
}

/** The failed jobs of `jobs` that are checks of `list`, its followers left out, or null when a failed one is neither. */
function bodyJobsOf(list: BodyChecks, jobs: readonly CiJob[]): readonly BodyJob[] | null {
  const failed = jobs.filter((job) => job.conclusion === "failure" && !list.follows.includes(job.name));
  const matched = failed.flatMap((job) => {
    const check = list.checks.find((each) => isCheckOf(each, job));
    return check === undefined ? [] : [{ job, check }];
  });
  return matched.length === failed.length ? matched : null;
}

/** Whether the `failed` job is the check: by its `job` name, and for a check that is one `step`, by that step having failed. */
const isCheckOf = ({ job, step }: BodyCheck, failed: CiJob): boolean =>
  failed.name === job && (step === undefined || (failed.failedSteps ?? []).some((name) => name.startsWith(step)));

/**
 * Whether only a follower of `list` is red in `feedback`, the description was edited, and the `run` has not completed with a rerun of listed jobs alone: its red is the earlier attempt's, and the rerun of the body checks is under way. The jobs of
 * the rerun are those still to run and those that ended after that red; the ones an attempt carries over keep their earlier end.
 */
function isRerunUnderWay({ list, feedback, run }: BodyFacts): boolean {
  const isFollowerAlone = feedback.failures.length > 0 && feedback.failures.every(({ name }) => list.follows.includes(name));
  const { failedAt, bodyEditedAt } = feedback;
  const isUntold = typeof bodyEditedAt !== "number" || failedAt === null;
  if (!isFollowerAlone || run.status === "completed" || isUntold) return false;
  const reran = (run.jobList ?? []).filter((job) => job.status !== "completed" || (timeOf(job.completedAt) ?? 0) > failedAt);
  return reran.every(({ name }) => list.follows.includes(name) || list.checks.some(({ job }) => job === name));
}

/** How the failed body `jobs` of the `run` stand against the last edit, made at `editedAt` (null for never), at the time `now`. */
function editedRedOf({ run, now }: BodyFacts, jobs: readonly BodyJob[], editedAt: number | null): BodyRed {
  const ends = jobs.map(({ job }) => timeOf(job.completedAt));
  if (ends.includes(null)) return OTHER_RED;
  const since = jobs.filter((_, at) => editedAt === null || editedAt <= ends[at]!);
  if (editedAt === null || since.length > 0) return { state: "unedited", checks: since.map(({ check }) => check) };
  const checks = jobs.map(({ check }) => check);
  if (run.status !== "completed") return { state: "waiting", checks };
  const runEnd = Math.max(...(run.jobList ?? []).map((job) => timeOf(job.completedAt) ?? 0));
  return { state: now - Math.max(runEnd, editedAt) < BODY_RERUN_START_MS ? "waiting" : "not-rerun", checks };
}

/** The time in the ISO `text`, in milliseconds, or null for none. */
function timeOf(text: string | null | undefined): number | null {
  const at = Date.parse(text ?? "");
  return Number.isNaN(at) ? null : at;
}
