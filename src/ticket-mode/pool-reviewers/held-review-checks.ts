// @ts-check
/**
 * What the checks of a head say when the board's own review hold may be what keeps them from green (HEY-391): pure readings of the check list, for `pool-approval-coverage.ts`, which reads the hold's record and the job's log.
 *
 * A required `gate` may need `deliberateRefusals`, whose step waits while `hold:board` is the only hold and then fails, and the hold ends only with a review the board starts on a head whose checks have settled.
 *
 * SKIPPED RUNS HIDE NOTHING HERE. One head holds more than one run of a workflow (a code run and a `labeled` or `edited` one that skips the heavy jobs), so each name is read by its newest run that is not skipped.
 *
 * A CANCELLED JOB SAYS NOTHING WHERE AN EARLIER RUN OF THE SAME HEAD ANSWERED. An `edited` run is cancelled by the next one, which skips the jobs it does not need, so "cancelled" would be all that is left of them for good (a11ign#5842). It
 * holds the head only when no earlier run gave that job a result, as when the code run itself was cancelled.
 */
import { isAtLeastAsNew, newestPerName, normaliseConclusion, workflowRunIdOf } from "../../ci/newest-check-run.ts";
import type { RollupEntry } from "../../ci/newest-check-run.types.ts";
import { groupBy } from "../../lib/values/group-by.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { HOLD_OWN_JOBS, isBrokenRed } from "../../pulls/pr-state/red-pr.ts";
import type { Check, ConcludedCheck, Refusal, RerunCandidate } from "./held-review-checks.types.ts";

/** The job that runs `merge-guard --ci-gate`, and so holds the refusal. */
export const REFUSAL_JOB = "deliberateRefusals";

/** The job that is red only because it needs {@link REFUSAL_JOB}, or another of its workflow. */
const GATE_JOB = "gate";

/** The conclusions of a check that holds nothing: it passed, or had nothing to say. Any other, and a check with none yet (still running), holds the head. */
export const HOLDS_NOTHING: readonly string[] = ["success", "skipped", "neutral"];

/** The one reason a `deliberateRefusals` job gives that the board's own hold, and no other holder, made. */
export const BOARD_HOLD_REASON = /^#\S+ IS HELD by board, so it must not merge\b/;




/** A commit status's state as a check run's conclusion: null while it is pending. */
const STATUS_CONCLUSIONS: Readonly<Record<string, string>> = { SUCCESS: "success", FAILURE: "failure", ERROR: "failure" };

/** Whether `check` concluded and holds nothing. PURE. */
const isGreen = (check: Check): boolean => HOLDS_NOTHING.includes(check.conclusion ?? "");

/** Whether `check` concluded red, as the org's one decider reads it (`red-pr.ts`), with no hold excusing any job. PURE. */
const isFailed = (check: Check): boolean => isBrokenRed({ statusCheckRollup: [{ name: check.name, conclusion: (check.conclusion ?? "").toUpperCase() }] }, { holdStands: () => false });

/**
 * The `deliberateRefusals` of the head of `state` when it is failed, cancelled, running or queued and nothing but it and `gate` is not green ({@link areOtherChecksPassing}), or null. It reads no log, and says nothing of who holds the head. PURE.
 */
export function heldRefusalOf(state: ReviewState): Refusal | null {
  const refusal = newestRefusalOf(state);
  if (refusal === null) return null;
  const { detailsUrl, conclusion, failed: hasFailed } = refusal;
  if (!hasFailed && conclusion !== null && conclusion !== "cancelled") return null;
  return areOtherChecksPassing(state) ? { detailsUrl, failed: hasFailed } : null;
}

/** The newest `deliberateRefusals` of the head of `state` when it is not green, with its conclusion (null while it has none), or null. PURE. */
export function newestRefusalOf(state: ReviewState): (Refusal & Readonly<ConcludedCheck>) | null {
  const refusal = newestUnskipped(checksOf(state)).find((check) => check.name === REFUSAL_JOB);
  if (refusal === undefined || isGreen(refusal)) return null;
  return { detailsUrl: refusal.detailsUrl, conclusion: refusal.conclusion, failed: isFailed(refusal) };
}

/**
 * Whether nothing but `deliberateRefusals` and `gate` keeps the head of `state` from green: the check list is whole, every other required check has reported, and every other check has passed. A failed or cancelled one is let be only when the
 * branch does not require it (`state.unrequiredRed`) and its workflow run holds neither job, since `gate` can only need jobs of its own workflow. PURE.
 */
export function areOtherChecksPassing(state: ReviewState): boolean {
  if (state.view.checksCut !== undefined) return false;
  const checks = checksOf(state);
  if (isRequiredMissing(state, checks)) return false;
  const holdRuns = new Set<number | null>(checks.filter((check) => HOLD_OWN_JOBS.includes(check.name)).map(workflowRunIdOf).filter((run) => run !== null));
  const isExcused = (check: Check): boolean => check.conclusion !== null && (state.unrequiredRed ?? []).includes(check.name) && !holdRuns.has(workflowRunIdOf(check));
  return newestUnskipped(withoutAnswered(checks)).every((check) => HOLD_OWN_JOBS.includes(check.name) || isGreen(check) || isExcused(check));
}

/** Whether a required check of `state` other than `gate` is not among `checks`, which is all that has reported: it may yet fail. PURE. */
function isRequiredMissing(state: ReviewState, checks: readonly Check[]): boolean {
  const required = Array.isArray(state.view.requiredChecks) ? (state.view.requiredChecks as string[]) : [];
  return required.some((name) => name !== GATE_JOB && checks.every((check) => check.name !== name));
}

/** Every check of the head of `state`, superseded runs included. PURE. */
function checksOf(state: ReviewState): Check[] {
  return Array.isArray(state.view.statusCheckRollup) ? state.view.statusCheckRollup.map(checkOfEntry) : [];
}

/** `entry` of the rollup as a {@link Check}: a check run by its `name`, a commit status by its `context` and `state`. PURE. */
function checkOfEntry(entry: RollupEntry): Check {
  const conclusion = entry?.state === undefined ? normaliseConclusion(String(entry?.conclusion ?? "")) : STATUS_CONCLUSIONS[String(entry.state)] ?? null;
  const detailsUrl = typeof entry?.detailsUrl === "string" ? entry.detailsUrl : null;
  return { name: String(entry?.name ?? entry?.context ?? ""), conclusion, detailsUrl, startedAt: entry?.startedAt, completedAt: entry?.completedAt };
}

/** `checks` without each cancelled one whose job an earlier run of the head had already concluded, skipped included. PURE. */
function withoutAnswered(checks: readonly Check[]): Check[] {
  const answers = checks.filter((check) => check.conclusion !== null && check.conclusion !== "cancelled");
  const isAnswered = (cancelled: Check): boolean => answers.some((answer) => answer.name === cancelled.name && !isAtLeastAsNew(stampOf(answer), stampOf(cancelled)));
  return checks.filter((check) => check.conclusion !== "cancelled" || !isAnswered(check));
}

/** `check` as the comparator of runs takes it: an address it does not have is empty. PURE. */
const stampOf = (check: Check) => ({ ...check, detailsUrl: check.detailsUrl ?? "" });

/** The newest run of each name among the `checks` that are not skipped. PURE. */
function newestUnskipped(checks: readonly Check[]): Check[] {
  return newestPerName(checks.filter((check) => check.conclusion !== "skipped") as never) as unknown as Check[];
}

/**
 * The newest `deliberateRefusals` of each workflow run of the head of `state` that failed or was cancelled, oldest run first. PURE.
 */
export function rerunCandidatesOf(state: ReviewState): RerunCandidate[] {
  const checks = checksOf(state);
  const runs = groupBy(checks.filter((check) => check.name === REFUSAL_JOB), (check) => workflowRunIdOf(check));
  const oldestFirst = [...runs].toSorted((first, second) => (first[0] ?? 0) - (second[0] ?? 0));
  return oldestFirst.flatMap(([run, attempts]) => newestUnskipped(attempts).flatMap((check) => candidateOf(check, run)));
}

/** `check`, of the workflow run `run`, as a list of one candidate, or none when it is not one to rerun. PURE. */
function candidateOf(check: Check, run: number | null): RerunCandidate[] {
  const { detailsUrl } = check;
  const hasFailed = isFailed(check);
  if (detailsUrl === null || !(hasFailed || check.conclusion === "cancelled")) return [];
  return [{ detailsUrl, run: String(run ?? detailsUrl), failed: hasFailed }];
}
