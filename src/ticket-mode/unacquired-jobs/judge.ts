/**
 * module: what is made of a run that holds a job GitHub never gave a machine (HEY-394). PURE.
 *
 * AN UNACQUIRED JOB ended `cancelled` or `failure`, ran no step, and carries GitHub's "not acquired by Runner" annotation: the code host says so as `CiJob.notAcquired` (contract 5.5). Nothing of ours ran, so the board runs it again
 * itself, at most {@link MAX_TRIES} times, and tells no worker of it meanwhile.
 */
import type { CiJob, CiRun } from "../../plugins/contracts/code-host.ts";
import { triesAfter } from "./job-tries.ts";
import type { AttemptEnd, Facts, Judgement } from "./judge.types.ts";
import type { UnacquiredRecord, WaitView } from "./store.types.ts";

/** The most reruns the board makes for one job of a run. */
export const MAX_TRIES = 8;
const MINUTE_MS = 60_000;
/** The wait before each try, from the end of the newest unacquired job: the last one repeats. */
const WAIT_MINUTES = [5, 15, 30, 60] as const;
/** How long a red is held back when the host cannot say whether its job is unacquired. */
export const UNSAID_HOLD_MS = 15 * MINUTE_MS;

/** The wait before the try that follows `tries` reruns (ms). */
export const waitAfter = (tries: number): number => WAIT_MINUTES[Math.min(tries, WAIT_MINUTES.length - 1)] * MINUTE_MS;

const NONE: Judgement = { kind: "none" };
const FAILED: ReadonlySet<string> = new Set(["failure", "cancelled", "timed_out"]);
const UNSTARTED: ReadonlySet<string> = new Set(["failure", "cancelled"]);

/**
 * Whether a job conclusion is one that counts as failed.
 * @param conclusion the job's conclusion, or none
 */
const isFailedConclusion = (conclusion: unknown): boolean => typeof conclusion === "string" && FAILED.has(conclusion);

/**
 * Whether a job conclusion is one that ended before it started.
 * @param conclusion the job's conclusion, or none
 */
const isUnstarted = (conclusion: unknown): boolean => typeof conclusion === "string" && UNSTARTED.has(conclusion);

const namesOf = (jobs: readonly CiJob[]): string[] => jobs.map(({ name }) => name);
const timeOf = (value: unknown): number => (typeof value === "string" ? Date.parse(value) : 0);

/** What `run` is at `now`, given the `record` kept of it. A host that does not say the run's commit says none of the facts, and its runs are none of this. */
export function judge(run: CiRun, now: number, record: UnacquiredRecord | undefined): Judgement {
  const { headSha: head, jobList } = run;
  if (head === undefined || jobList === undefined) return NONE;
  const failed = jobList.filter(({ conclusion }) => isFailedConclusion(conclusion));
  const unacquired = failed.filter(({ notAcquired }) => notAcquired === true);
  const { tries } = triesAfter(record, jobList, namesOf(unacquired));
  const facts = { run, head, jobList, failed, unacquired, record, tries };
  const unsaid = unsaidOf(facts, now);
  if (unsaid !== null) return unsaid;
  return run.status === "completed" ? judgeEnded(facts, now) : judgeGoing(facts);
}

/**
 * What a run is, at `now`, while the host cannot say of one of its `failed` jobs, or null when it says enough of them, of the `unacquired` ones and of the `record`. A job that ended recently holds every red of the run back. Past that, with no job known to be unacquired, what was held stays held only until
 * shortly after its next look was due, so one failed read neither tells a red nor forgets the count, and a lasting one cannot hide it for good.
 */
function unsaidOf({ failed, unacquired, record }: Facts, now: number): Judgement | null {
  const cannotSay = failed.filter(({ conclusion, notAcquired }) => isUnstarted(conclusion) && notAcquired === undefined);
  if (cannotSay.some(({ completedAt }) => now < timeOf(completedAt) + UNSAID_HOLD_MS)) return { kind: "unsaid", hidden: namesOf(failed) };
  if (cannotSay.length === 0 || unacquired.length > 0) return null;
  const isStillHeld = record !== undefined && now < (record.view?.at ?? 0) + UNSAID_HOLD_MS;
  return { kind: "unsaid", hidden: isStillHeld ? record.hidden : [] };
}

const lastEndOf = (jobs: readonly CiJob[]): number => Math.max(0, ...jobs.map(({ completedAt }) => timeOf(completedAt)));

/** Whether a failed `job` is a failure of its own: neither unacquired nor one created once the last unacquired job had ended at `lastEnd`. */
const isReal = (job: CiJob, lastEnd: number): boolean => job.notAcquired !== true && !(timeOf(job.createdAt) >= lastEnd);

/** A run that has not completed, by its `facts`: nothing is asked of it. After a rerun it is that rerun, under way. A real failure in it is told. */
function judgeGoing(facts: Facts): Judgement {
  const { head, jobList, unacquired } = facts;
  const hidden = hiddenWhileGoing(facts);
  return hidden === null ? NONE : { kind: "held", head, jobList, hidden, unacquired, view: goingView(facts), due: false };
}

/** The jobs of a run under way that no worker is told of: the `failed` ones that are not real beside its `unacquired` ones, else those its `record` hid that have not failed; null when it has neither. PURE. */
function hiddenWhileGoing({ failed, unacquired, record }: Facts): readonly string[] | null {
  if (unacquired.length === 0) return record === undefined ? null : record.hidden.filter((name) => failed.every((job) => job.name !== name));
  const lastEnd = lastEndOf(unacquired);
  return namesOf(failed.filter((job) => !isReal(job, lastEnd)));
}

function goingView({ unacquired, record, tries }: Pick<Facts, "unacquired" | "record" | "tries">): WaitView | null {
  if (record !== undefined && tries > 0) return { state: "running", try: tries, at: record.askedAt ?? record.refused?.at ?? 0 };
  return unacquired.length === 0 ? null : { state: "waiting", try: 1, at: lastEndOf(unacquired) + waitAfter(0) };
}

/** What a completed `run` of the commit `head` is at `now`, with its `jobList`, its `failed` and `unacquired` jobs, its `record` and its `tries`: a real failure among them means the run is not this module's. */
function judgeEnded({ run, head, jobList, failed, unacquired, record, tries }: Facts, now: number): Judgement {
  if (unacquired.length === 0) return NONE;
  const lastEnd = lastEndOf(unacquired);
  if (failed.some((job) => isReal(job, lastEnd))) return { kind: "beside-real", hidden: namesOf(unacquired) };
  const view = endedView({ attempt: run.attempt ?? 1, lastEnd, tries }, record);
  return { kind: "held", head, jobList, hidden: namesOf(failed), unacquired, view, due: view.state === "waiting" && now >= view.at };
}

/**
 * How a completed run of unacquired jobs, at `attempt`, last ended at `lastEnd` and with `tries` made for its most tried job, stands by its `record`: the last rerun still to show, out of tries, or waiting for the next one. A rerun the host answered is shown as another attempt,
 * so while the attempt is the one asked at, it is under way. One the host never answered (the board stopped in between) has used its try, and its wait runs from the ask; so does a refused one.
 */
function endedView({ attempt, lastEnd, tries }: AttemptEnd, record: UnacquiredRecord | undefined): WaitView {
  const isAskedHere = record?.attempt === attempt;
  if (isAskedHere && record.answered === true) return { state: "running", try: tries, at: record.askedAt ?? lastEnd };
  if (tries >= MAX_TRIES) return { state: "spent", try: tries, at: lastEnd };
  const lost = isAskedHere ? record.askedAt ?? 0 : 0;
  return { state: "waiting", try: tries + 1, at: Math.max(lastEnd, record?.refused?.at ?? 0, lost) + waitAfter(tries) };
}
