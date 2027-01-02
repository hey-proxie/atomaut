// @ts-check

import type { CancellableCheck, CheckRollup, CheckRunEntry, NameableRun, Named, NewestRun, RunAddress, RunStamp, StampedTimes } from "./newest-check-run.types.ts";

/** A run still in flight reports this rather than null, so it must not be read as a completion time. */
export const ZERO_DATE = "0001-01-01T00:00:00Z";

const real = (v: StampedTimes["completedAt"]) => (v && v !== ZERO_DATE ? v : "");

/**
 * When a run last said anything. `completedAt` if it has finished, else `startedAt`.
 * ISO-8601 sorts lexically, so string comparison is a real ordering here rather than a shortcut.
 * @param check the run, with its completion and start times
 * @param check.completedAt when the run finished, or null while it runs
 * @param check.startedAt when the run started, or null when it has no start
 */
const stampOf = (check: StampedTimes) => real(check.completedAt) || real(check.startedAt) || "";

/**
 * The newest run of ONE name's conclusion, or null when that name has no run at all.
 *
 * **NO RUN MEANS PENDING, NEVER FAILURE.** `gh pr checks` reports `fail` for a name the current run has
 * not reached yet, because a superseded run of that name is still on the head. Returning null here — and
 * making the caller decide what an absent answer means — is what keeps "has not answered" and "answered
 * badly" from being the same word.
 * @param rollup the check runs of one head, superseded ones included
 * @param name the check's name
 */
export function newestConclusionOf(rollup: CheckRunEntry[], name: string): string | null {
  const newest = newestPerName(rollup).find((c) => c.name === name);
  return newest ? (newest.conclusion || null) : null;
}

/**
 * The newest run of each check NAME — never `find`, which returns the OLDEST because the rollup is a
 * union in insertion order.
 *
 * GitHub's rollup keeps superseded runs, so a predicate asking whether any run failed answers about every
 * attempt ever made. Keyed by name, the result asks what each check says now, and a re-run of the same
 * commit (which keeps its sha) is not mistaken for a new answer.
 *
 * The RETURN type has a required `name`: the loop skips any entry without one, so every value that comes
 * back has passed that filter. Typing it as optional would describe what the input might be, not what the output is.
 * @param rollup the check runs of one head, superseded ones included
 */
export function newestPerName<T extends NameableRun>(rollup: T[] | null = []): Named<T>[] {
  const best = new Map<string, Named<T>>();
  const checks = rollup ?? [];
  for (const check of checks) {
    if (isNamed(check)) keepIfNewest(best, check);
  }
  return best.values().toArray();
}

const isNamed = <T extends NameableRun>(check: T): check is Named<T> => Boolean(check?.name);

function keepIfNewest<T extends NameableRun>(best: Map<string, Named<T>>, check: Named<T>): void {
  const seen = best.get(check.name);
  if (!seen || isAtLeastAsNew(check, seen)) best.set(check.name, check);
}

/**
 * IS `subject` AT LEAST AS NEW AS `reference`? THE ONE COMPARATOR FOR "THE NEWEST RUN OF A NAME".
 *
 * **By workflow run, when both entries name a different one; otherwise by time.** Completion time is the wrong
 * clock when one attempt at a head supersedes another: a cancelled run can complete before an older run that
 * succeeds later, and by time the success would read as newest while GitHub still blocks on the cancelled run.
 *
 * The fallback is `completedAt`, else `startedAt`, the ZERO_DATE read as absence, and an untimed entry losing to
 * a timed one. It applies to a MIXED pair (one run id, one not) and to two entries in the SAME run (a re-run job),
 * because neither pair has an order the ids can state.
 * @param subject the entry being judged
 * @param subject.completedAt when the entry finished, or null while it runs
 * @param subject.startedAt when the entry started, or null when it has no start
 * @param subject.detailsUrl the run's URL, which names its workflow run, or null
 * @param reference the entry it is judged against
 * @param reference.completedAt when the entry finished, or null while it runs
 * @param reference.startedAt when the entry started, or null when it has no start
 * @param reference.detailsUrl the run's URL, which names its workflow run, or null
 */
export function isAtLeastAsNew(subject: RunStamp, reference: RunStamp): boolean {
  const [subjectRun, referenceRun] = [runIdOfStamp(subject), runIdOfStamp(reference)];
  if (subjectRun !== null && referenceRun !== null && subjectRun !== referenceRun) return subjectRun > referenceRun;
  return stampOf(subject) >= stampOf(reference);
}

/** {@link workflowRunIdOf} for an entry whose `detailsUrl` may be left out. */
const runIdOfStamp = ({ detailsUrl = "" }: RunStamp): number | null => workflowRunIdOf({ detailsUrl });

/**
 * The workflow run a check run belongs to, read from its `detailsUrl` (`.../actions/runs/<id>/job/<job>`) -- or
 * `null` when the entry names none: a status context, a hand-built fixture, or a REST read that did not select
 * the URL.
 *
 * Workflow run ids are issued in creation order and stay below 2^53, so they compare as numbers.
 * @param check the entry whose run is wanted
 * @param check.detailsUrl the run's URL, which names its workflow run, or null
 */
export function workflowRunIdOf(check: RunAddress): number | null {
  const match = /\/actions\/runs\/(\d+)(?:[/?#]|$)/.exec(check?.detailsUrl ?? "");
  return match ? Number(match[1]) : null;
}

/**
 * The one spelling of success, in the normalised vocabulary -- lower case, like every other conclusion.
 *
 * EXPORTED because `queue-stalled.ts` compares a normalised conclusion in several places, and a literal there
 * is a copy of a fact that file learns the vocabulary for from here.
 */
export const SUCCESS = "success";

/**
 * The newest `name` run's conclusion, normalised -- or `null` for a run still in flight, which GitHub reports as
 * `conclusion: ""`, and for a name with no run at all.
 * @param runs the check runs of one head
 * @param name the check's name
 */
export function newestConclusion(runs: CheckRollup | null, name: string): string | null {
  const newest = newestRun(runs, name);
  return newest === null ? null : normaliseConclusion(newest.conclusion);
}

/**
 * The newest run of `name` on this head, chosen by `isAtLeastAsNew` -- or `null`.
 *
 * ONE SCAN, so a conclusion and the run that produced it can never come from two derivations of "newest" that
 * disagree on a head whose runs tie or carry no stamps.
 * @param runs the check runs of one head
 * @param name the check's name
 */
export function newestRun(runs: CheckRollup | null, name: string): NewestRun | null {
  const matching = (runs ?? []).filter((run) => run?.name === name);
  if (matching.length === 0) return null;
  let best = matching[0];
  for (const run of matching.slice(1)) best = isAtLeastAsNew(run, best) ? run : best;
  return best;
}

/**
 * ONE VOCABULARY, normalised at every edge that reads a conclusion.
 *
 * **Two APIs spell the same verdict differently.** `gh pr list --json statusCheckRollup` says
 * `COMPLETED / SUCCESS / FAILURE / ""`; `gh api .../check-runs` says `completed / success / null`. So a
 * comparison against the lowercase literal never matches an uppercase `CANCELLED`, and the branch is dead.
 * `gh` spells absence three ways across its own sources (`null`, `""`, UPPER CASE), and a population read
 * across them sums correctly and reports wrongly.
 * @param conclusion the conclusion as one API or the other spelled it
 * @returns lower-cased, with every spelling of absence collapsed to `null`
 */
export function normaliseConclusion(conclusion = ""): string | null {
  return conclusion ? conclusion.toLowerCase() : null;
}

const ROLL_UP_CHECK = /(^|[\s/])gate$/i;

/**
 * Whether a check is the roll-up `gate`, which reports other jobs' results and names no cause of its own.
 * It is pure: ticket mode asks it of a red check (`ticket-mode/pool-checks/pool-checks.ts`).
 * @param name the check's name
 */
export const isRollUpCheck = (name: string): boolean => ROLL_UP_CHECK.test(name);

const END_JOB_CHECK = /^end-(.+)$/;

/**
 * Whether `name` is named as a job that ends a run is (HEY-680). It is asked only of a name already known to follow others: see {@link isEndJobAmong} for any check.
 * @param name the check's name
 */
export const isEndJobName = (name: string): boolean => END_JOB_CHECK.test(name);

/**
 * Whether the check `name` is the job that ends a run for another of `names` (HEY-680): `end-lint` beside `lint`, which failed and of which it says nothing more. Alone, as for a job cut at its
 * time limit, it is the red check that names that job. A job that is merely named `end-…`, as an end-to-end suite is, has no such other check.
 * @param name the check's name
 * @param names the names of the checks it is red among
 */
export function isEndJobAmong(name: string, names: readonly string[]): boolean {
  const ended = END_JOB_CHECK.exec(name)?.[1];
  return ended !== undefined && names.some((other) => other === ended || other.startsWith(`${ended} (`) || other.startsWith(`${ended} / `));
}

const isCancelled = (check: CancellableCheck): boolean => String(check?.conclusion ?? check?.state ?? "").toUpperCase() === "CANCELLED";

/**
 * `rollup` without the cancelled runs a name has another run for: a run GitHub cancelled because a later one replaced it is a duplicate, not a failure, and whichever of the two finished last it must not hold a
 * reviewer back from a head whose other run of that name passed. A name whose only run is cancelled keeps it, and so does not settle (a run is known by its `name`, as {@link newestPerName} knows it); a name's other run still running or failed decides it as before.
 * @param rollup the check runs of one head
 */
export function withoutSupersededRuns<T extends CancellableCheck>(rollup: readonly T[]): T[] {
  const answered = new Set(rollup.filter((check) => !isCancelled(check)).map((check) => check?.name));
  return rollup.filter((check) => !isCancelled(check) || typeof check?.name !== "string" || !answered.has(check.name));
}
