/**
 * What the check rollup and the review gate say about a pull request's checks: whether they have settled, which red is only a superseded run,
 * which review a red check waits on, which blocking check has run too long, when the newest red run started, and what the refusals job said.
 */
import { newestPerName } from "../../../ci/newest-check-run.ts";
import { NO_VERDICT } from "../../../merge-guard/checks-rule.ts";
import { anyChecksRed } from "../../pr-state.ts";
import { requiredCheckNames } from "../../causes/pr-checks.ts";
import { blockingChecks, checksSettledGreen, conclusionOf, stillRunning } from "../../../ticket-mode/reviewer-gate/verdict-orders.ts";

/**
 * PAID BY A RED TICK, OR BY ONE HOLDING A GREEN DRAFT (#3448). A healthy queue of ready pull requests never asks what is required, so
 * the UNCONDITIONAL read count is unchanged -- see `GH_READS` for what that count actually is, and for the correction that had to be
 * made to this very comment. A green DRAFT is the other asker: it is the pull request the ready-flip reaches, and the flip over a red
 * verify stamp is allowed only on a list of required checks that was actually read (`stampWithholdsReady`).
 *
 * (Extracted from `main`, which reached `complexity` 17 with the ternary inline -- the same seam the
 * dead man's switch took, and for the same reason: `main` is about delivering what the gate found.)
 *
 * @param prs the queue's pull requests, judged for red checks or a green draft
 * @param [read] the required-checks read, a seam so a test can count the calls
 */
export function requiredWhenNeeded(prs: any[], read: () => string[] | null = requiredCheckNames) {
  return anyChecksRed(prs) || anyGreenDraft(prs) ? read() : null;
}

function anyGreenDraft(prs: any[]) {
  return prs.some((pr) => pr?.isDraft === true && checksSettledGreen(newestPerName(pr?.statusCheckRollup ?? [])) === true);
}

/**
 * `true` settled green, `false` settled red, `null` nothing settled (none, or still running) -- on the checks that can
 * hold the pull request. A red that exists only because a superseded run is cancelled while another still runs is
 * NOT red, exactly as in `failingChecksOrder`: the two must agree or `red` would name a pull request that order skips.
 * @param pr the pull request whose checks are read
 * @param required the required check names, or null when unread
 */
export function settledChecksOf(pr: any, required: string[] | null): boolean | null {
  const onHead = newestPerName(pr?.statusCheckRollup ?? []);
  const blocking = blockingChecks(onHead, required);
  const settled = checksSettledGreen(blocking);
  return settled === false && redOnlyBySupersededRun(blocking, onHead) ? null : settled;
}

/**
 * PURE. Is every red among these blocking checks a CANCELLED one, while something else on the head still runs?
 *
 * #1916, #1007's shape a second time. `checks-rule.ts` ruled in #1007 that a cancelled run is NO VERDICT -- the
 * replacement is already going -- and this file kept its own copy of the predicate without that ruling. Measured
 * on #1914 at `63b11ecc` and #1924 at `c0864658`, 2026-09-22: two `ci` runs fired on one head a second apart,
 * `cancel-in-progress` killed the first, and the required `gate` existed ONLY in the cancelled run while the live
 * run's `ts / run` was still going. `newestPerName` had nothing newer to choose, so the gate sent
 * `pr-checks-failing` to an author whose PR went `CLEAN` minutes later.
 *
 * ONLY WHILE SOMETHING ELSE STILL RUNS. A cancelled check that is genuinely the last word held #1605 BLOCKED;
 * with nothing in flight on the head it is still settled red and still reaches its author, never silence.
 * `NO_VERDICT` is IMPORTED: the rollup spells it in upper case, the REST read in lower (#1100), and the concept is one ruling either way.
 *
 * @param blocking the checks that can hold the pull request
 * @param head every check on the head
 */
export function redOnlyBySupersededRun(blocking: any[], head: any[]) {
  const red = blocking.filter((c) => checksSettledGreen([c]) === false);
  return red.length > 0 && red.every((c) => conclusionOf(c) === NO_VERDICT.toUpperCase()) && head.some(stillRunning);
}

/**
 * a11ign#5528, agent-org#1538: THE ACT THAT CLEARS A RED PULL REQUEST, when every failing blocking check names one. `review` is a reviewer's
 * verdict; `human` is a person's act, which the gate does not order a reviewer for (`fileReviewGatedHuman` asks the chairman instead).
 *
 * THE MARKER IS READ FOR THE HEAD IT WAS READ AT (`checkMarkersHead`): a head that moved since is unmarked until its own checks are read, so a
 * review of the old head never clears the new one. A failing check with no marker, or a red set with any unmarked member, is `null`, and that
 * pull request is red exactly as before (`failingChecksOrder`). A superseded-run red is `null` for the same reason it is not red there.
 *
 * @param pr the pull request whose failing checks are read
 * @param required the required check names, or null when unread
 * @returns `review`, `human`, or `null` for "not review-gated"
 */
export function reviewGateOf(pr: any, required: string[] | null = null): "review" | "human" | null {
  const onHead = newestPerName(pr?.statusCheckRollup ?? []);
  const blocking = blockingChecks(onHead, required);
  if (checksSettledGreen(blocking) !== false || redOnlyBySupersededRun(blocking, onHead)) return null;
  const markers = pr?.checkMarkersHead === pr?.headRefOid ? (pr?.checkMarkers ?? {}) : {};
  const failing = blocking.filter((c) => checksSettledGreen([c]) === false);
  const acts: (string | undefined)[] = failing.map((c) => markers[String(c?.name ?? "")]);
  if (acts.length === 0 || acts.some((act) => act === undefined)) return null;
  return acts.includes("human") ? "human" : "review";
}

/**
 * #3120: how long a blocking check may run before it is not `progressing`. MEASURED 2026-10-03 from `gh run list --workflow ci
 * --status completed --limit 300` on the project's own repository: of 193 success-or-failure runs the median was 7 min, p95 8, MAX 12; agent-org's
 * 67 were 2 min median, 3 max. 60 is five times the longest `ci` run in either repository, and is `ceo`'s own figure (#3120).
 */
export const CHECK_RUNNING_TOO_LONG_MINUTES = 60;
export const MS_PER_MINUTE = 60_000;
const RUNNING_STATUSES = Object.freeze(["IN_PROGRESS", "QUEUED"]);

/**
 * #3120: THE NEWEST RUN OF A BLOCKING CHECK THAT HAS BEEN RUNNING TOO LONG, or `null`. Read from the `statusCheckRollup` the gate
 * already holds -- each check carries `startedAt` -- so it costs no call and no timer.
 *
 * `newestPerName` FIRST, so an older run of the same name still `in_progress` beside a newer settled one does not count. A DRAFT is
 * never asked: a hung check on one is its author's work in progress. A check with NO readable `startedAt` is never accused --
 * absent is not an age, and a run that cannot be aged stays `progressing` as it always did. Of several hung checks the one that
 * started FIRST is named, so the order's key moves only when that check does.
 * @param pr the pull request whose checks are read
 * @param required the required check names, or null when unread
 * @param nowMs the clock the run's age is measured against
 */
export function hungCheckOf(pr: any, required: string[] | null, nowMs: number): { name: string; startedAt: string; runningMinutes: number; detailsUrl: string | null; } | null {
  if (pr?.isDraft === true) return null;
  const running = blockingChecks(newestPerName(pr?.statusCheckRollup ?? []), required)
    .filter((check) => RUNNING_STATUSES.includes(String(check?.status ?? "").toUpperCase()))
    .map((check) => ({ check, startedMs: Date.parse(check.startedAt ?? "") }))
    .filter(({ startedMs }) => Number.isFinite(startedMs) && nowMs - startedMs > CHECK_RUNNING_TOO_LONG_MINUTES * MS_PER_MINUTE)
    .sort((a, b) => a.startedMs - b.startedMs);
  if (running.length === 0) return null;
  const { check, startedMs } = running[0];
  return { name: String(check.name), startedAt: String(check.startedAt), runningMinutes: Math.floor((nowMs - startedMs) / MS_PER_MINUTE),
    detailsUrl: typeof check.detailsUrl === "string" && check.detailsUrl ? check.detailsUrl : null };
}

/**
 * When the newest failing run among a pull request's blocking checks started, or null when none carries a time. PURE.
 * @param pr the pull request, with its status checks
 * @param required the required checks, or null when they were not read
 */
export function redStartedAt(pr: any, required: string[] | null): string | null {
  return failingRunStartedAt(blockingChecks(newestPerName(pr?.statusCheckRollup ?? []), required));
}

/**
 * When the newest failing blocking check started, or `null`. THE LATEST, not the earliest: "main moved
 * since" is then true of EVERY red check, so the sentence never overstates. `checksSettledGreen([c])`
 * is `false` for exactly the settled-red ones.
 * @param blocking the checks that can hold the pull request
 */
export function failingRunStartedAt(blocking: any[]): string | null {
  const started = blocking.filter((c) => checksSettledGreen([c]) === false)
    .map((c) => String(c?.startedAt ?? "")).filter((t) => Number.isFinite(Date.parse(t)));
  return started.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
}

/** agent-org#1578: the project's own job, whose verdict the home is read beside. */
export const REFUSALS_JOB = "deliberateRefusals";

/**
 * The two jobs a `hold:` label turns red, and nothing else does: `deliberateRefusals` refuses a held pull
 * request on purpose (`merge-guard.ts --ci-gate`, "IS HELD by ..."), and `gate` is red only because it
 * `needs` it. Named here rather than read off the job so the gate stays a script that runs before any build.
 */
export const HOLD_RED_JOBS = ["deliberateRefusals", "gate"];

/**
 * agent-org#1578: WHAT THE PROJECT'S `deliberateRefusals` JOB SAID AT THIS HEAD, from the check rollup the tick already holds (no extra read). `null` is "not said yet or said nothing usable":
 * no run, a run still going, a cancelled one, or a conclusion this does not know. A skipped job is a pass, as `gate` counts it. Absence is never a pass.
 * @param pr the pull request
 * @param pr.statusCheckRollup the checks the rollup carries
 */
export function refusalsJobVerdict(pr: { statusCheckRollup?: unknown; }): "pass" | "refuse" | null {
  const run = newestPerName(Array.isArray(pr?.statusCheckRollup) ? pr.statusCheckRollup as any[] : []).find((check: any) => check?.name === REFUSALS_JOB) as { status?: string; conclusion?: string; } | undefined;
  if (!run || run.status !== "COMPLETED") return null;
  const conclusion = String(run.conclusion ?? "").toUpperCase();
  if (conclusion === "SUCCESS" || conclusion === "SKIPPED" || conclusion === "NEUTRAL") return "pass";
  const isFailedConclusion = conclusion === "FAILURE" || conclusion === "TIMED_OUT" || conclusion === "ACTION_REQUIRED" || conclusion === "STARTUP_FAILURE";
  if (isFailedConclusion) return "refuse";
  return null;
}
