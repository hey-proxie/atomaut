// @ts-check
/**
 * The rerun of a merge group's failed jobs (A11-371), and the answers to a removal that waits for it or starts a round. PURE: it reads no file, network or clock.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { CiRun, QueueFailure } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { failedTestOf } from "./failure-words.ts";
import { answer, carriedFrom, sayingFirst } from "./merge-queue-removals/head-records.ts";
import { holdStep, toTheRun } from "./merge-queue-removals/hold.ts";
import { noArmBecause, rearmStep } from "./merge-queue-removals/rearm.ts";
import { headOf } from "./merge-queue-removals/removal-reading.ts";
import { HOLD_AFTER, MAX_REARMS, RETRY_WAIT_MS } from "./merge-queue-types.ts";
import type { FailedRead, On, QueuePull, QueueStep, ReadJob } from "./merge-queue-types.types.ts";
import { RERUN_SETTLE_MS } from "./red-check-transitions/watch-step.ts";

/**
 * The start of the card's line for a pull request the queue removed for the jobs `names` (A11-371). PURE.
 * @param names the names of the failed jobs
 */
const ejectedNote = (names: readonly string[]): string => `ejected from the merge queue: ${names.join(", ")}`;

/**
 * The names of the failed jobs a removal's round is about. PURE.
 * @param failed the failed read of the removal
 * @param failed.jobs the failed jobs, with their logs read
 */
const namesOf = ({ jobs }: FailedRead): string[] => jobs.map(({ job }) => job.name);

/**
 * The reasons the infrastructure failed the jobs, joined. PURE.
 * @param jobs the failed jobs, with their logs read
 */
const reasonsOf = (jobs: readonly ReadJob[]): string => [...new Set(jobs.map(({ check }) => check.infrastructure))].join(" and ");

/**
 * Whether a rerun of the merge group's jobs could be made and judged: the run names a failed job, the code host can read a run's conclusion, and the removal is not the one that holds the pull request. PURE.
 * @param pull the pull request, as the watch read it
 * @param failure the run behind the removal
 * @param count the removals for failed checks at the head
 */
const canRetry = (pull: QueuePull, failure: QueueFailure, count: number): boolean => failure.jobs.length > 0 && pull.canReadRuns && count < HOLD_AFTER;

/**
 * THE END OF THE RERUN (A11-371). Passed: each failed test is written to the flake log, and the arm bot is asked to arm the pull request again, once for the head. Failed, or still not concluded {@link RETRY_WAIT_MS} after the rerun: the round starts, with the failing test quoted.
 * Still running: the record stays, and its card line says it is retrying. PURE.
 * @param pull the pull request, as the watch read it
 * @param event the runs event
 * @param event.known the record the entry holds for the head, with its rerun
 * @param event.runs the conclusions of the merge group's runs, or null when they could not be asked for
 * @param event.now the caller's clock
 */
export function onRuns(pull: QueuePull, { known, runs, now }: On<"runs">): QueueStep {
  const { retry } = known;
  const names = known.jobs ?? [];
  const verdict = rerunVerdict(retry.at, runs, now);
  if (verdict === "failed") return sayingFirst([levelLine(`${ejectedNote(names)}: the rerun did not pass (${pull.url})`, "error")], toTheRun(pull, known));
  if (verdict === "waiting") {
    if (now - retry.at < RETRY_WAIT_MS) return answer(known);
    return sayingFirst([levelLine(`${ejectedNote(names)}: the rerun had not concluded ${RETRY_WAIT_MS / 60_000} minutes after it was made (${pull.url})`, "error")], toTheRun(pull, known));
  }
  const rest = withoutKeys(known, "retry", "note");
  return { do: "record-flakes", head: known.head, candidates: retry.candidates, followUp: rearmStep(pull, { ...rest, step: "rearmed", rerunPassed: true }, `${names.join(", ")} passed on rerun`) };
}

/**
 * What the rerun of a merge group's jobs came to: `passed` when every run rerun has concluded green (a green read can only be the rerun's, since the runs were red); `failed` when one concluded otherwise, believed only once {@link RERUN_SETTLE_MS} have passed since the rerun,
 * because a read just after it can still show the failure that was rerun; else `waiting`, which is also what a run the host would not say anything of is. PURE.
 * @param at when the rerun was made
 * @param runs the conclusions of the merge group's runs, or null when they could not be asked for
 * @param now the caller's clock
 */
function rerunVerdict(at: number, runs: readonly (CiRun | null)[] | null, now: number): "passed" | "failed" | "waiting" {
  if (runs === null || runs.some((run) => run === null || run.status !== "completed")) return "waiting";
  if (runs.every((run) => run?.conclusion === "success")) return "passed";
  return now - at >= RERUN_SETTLE_MS ? "failed" : "waiting";
}

/**
 * The rerun the code host took, which the board waits on with the tests that failed, for the flake log; or refused, which is said, and the round starts. PURE.
 * @param pull the pull request, as the watch read it
 * @param event the rerun event
 * @param event.seen the failed read the rerun is for
 * @param event.runs the ids of the runs rerun
 * @param event.refused why the host refused the rerun, or null
 * @param event.now the caller's clock
 */
export function onRerunJobs(pull: QueuePull, { seen, runs, refused, now }: On<"rerun-jobs">): QueueStep {
  if (refused !== null) return sayingFirst([levelLine(`the failed jobs of the merge group behind ${pull.url} could not be rerun (${refused}): a round is started`, "error")], roundStep(pull, seen));
  const { count, prior, jobs } = seen;
  const names = namesOf(seen);
  const candidates = jobs.filter(({ check }) => check.infrastructure === null).map(({ job, check }) => ({ test: failedTestOf(check), check: job.name, run: job.detailsUrl }));
  const note = `${ejectedNote(names)}, retrying`;
  const record: QueueHead = { head: headOf(pull), step: "retrying", removals: count, jobs: names, retried: true, ...carriedFrom(prior), retry: { at: now, runs, candidates }, note };
  return answer(record, [levelLine(`${note} (${pull.url}): the failed jobs of its merge group were rerun before a worker is asked`, "info")]);
}

/**
 * The round for a removal after a failed `merge_group` run, held at the {@link HOLD_AFTER}th. A removal the board already reran the jobs of is on the card as sent to the run, so a pull request that is approved and out of the queue is never shown as idle (A11-371). PURE.
 * @param pull the pull request, as the watch read it
 * @param seen the failed read of the removal
 */
function roundStep(pull: QueuePull, seen: FailedRead): QueueStep {
  const { count, prior } = seen;
  const names = namesOf(seen);
  const sent = prior?.retried === true ? { note: `${ejectedNote(names)}, sent to the run` } : {};
  const record: QueueHead = { head: headOf(pull), step: "round", removals: count, jobs: names, roundStarted: true, ...carriedFrom(prior), ...sent };
  return holdStep({ pull, record, count, followUp: { round: { kind: "fix", seen, rearms: prior?.rearms ?? 0, willRearm: pull.canRearm && count < HOLD_AFTER } } });
}

/**
 * The answer to the newest removal of a pull request after a failed `merge_group` run, once its run and logs are read. When every failed job failed for an infrastructure reason (before the code ran) the pull request is put back in the queue, with no round, up to
 * {@link MAX_REARMS} times for a head and never at the removal that holds it. Otherwise the jobs are rerun once before any worker is asked (A11-371), or a round is started with the jobs' error lines: the third removal at a head is that round, whatever failed. A code host that
 * cannot ask the arm bot names an infrastructure removal for a person, as before. PURE.
 * @param pull the pull request, as the watch read it
 * @param seen the failed read of the removal
 */

export function onFailure(pull: QueuePull, seen: FailedRead): QueueStep {
  const { prior, jobs } = seen;
  const own = jobs.filter(({ check }) => check.infrastructure === null);
  const infrastructure = jobs.filter(({ check }) => check.infrastructure !== null);
  const rearmed = own.length === 0 && infrastructure.length > 0 ? onInfrastructureRemoval(pull, seen, infrastructure) : null;
  if (rearmed !== null) return rearmed;
  return own.length > 0 && prior?.retried !== true ? retryOrRound(pull, seen) : roundStep(pull, seen);
}

function onInfrastructureRemoval(pull: QueuePull, seen: FailedRead, infrastructure: readonly ReadJob[]): QueueStep | null {
  const { count, prior } = seen;
  const names = namesOf(seen);
  const because = `${names.join(", ")} failed for an infrastructure reason (${reasonsOf(infrastructure)})`;
  if (!pull.canRearm) {
    const note = `removed from the merge queue: ${because}`;
    return sayingFirst([`${note} (${pull.url})`], holdStep({ pull, record: { head: headOf(pull), step: "named", removals: count, jobs: names, note }, count, followUp: {} }));
  }
  if (count < HOLD_AFTER && (prior?.rearms ?? 0) < MAX_REARMS) return rearmStep(pull, { head: headOf(pull), step: "rearmed", removals: count, jobs: names, ...carriedFrom(prior) }, because);
  return null;
}

/**
 * THE RERUN OF A MERGE GROUP'S FAILED JOBS, made once for a head before any worker is asked (A11-371), or the round as before when the jobs are not rerun: the code host cannot read a run's conclusion, so a rerun could not be judged; the run behind the removal could not be read
 * or names no job; the removal is the {@link HOLD_AFTER}th; or the arm bot would not be asked once the jobs pass (the pull request is not approved at its head, conflicts, is held or has used its re-arms), which is said. PURE.
 * @param pull the pull request, as the watch read it
 * @param seen the failed read of the removal
 */
function retryOrRound(pull: QueuePull, seen: FailedRead): QueueStep {
  const { failure, count, prior } = seen;
  if (failure === null || !canRetry(pull, failure, count)) return roundStep(pull, seen);
  const blocked = noArmBecause(pull, { head: headOf(pull), step: "rearmed", removals: count, ...carriedFrom(prior) });
  if (blocked !== null) return sayingFirst([levelLine(`the failed jobs of the merge group behind ${pull.url} are not rerun: ${blocked}`, "error")], roundStep(pull, seen));
  const addresses = failure.jobs.map(({ detailsUrl }) => detailsUrl);
  const runs = addresses.map(runIdOf).filter((id): id is number => id !== null);
  if (runs.length !== addresses.length) return roundStep(pull, seen);
  return { do: "rerun-jobs", addresses, runs: [...new Set(runs)], seen };
}

/**
 * The id of the run a job's page belongs to (`.../actions/runs/<id>/job/<id>`), or null for an address that names no job, which the code host leaves out of a rerun. PURE.
 * @param detailsUrl the address of the job's page
 */
export function runIdOf(detailsUrl: string): number | null {
  const id = /\/actions\/runs\/(\d+)\/job\/\d+/.exec(detailsUrl)?.[1];
  return id === undefined ? null : Number(id);
}
