#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: close the rows every PR merged in the window declared, riding trunk.yml's push and nightly's hourly cron
/**
 * Imports are relative, never the package specifier, because this job runs with actions/checkout and nothing else.
 * Running it twice against the same window closes nothing twice: the common outcome is ALREADY CLOSED, closurePlan's own already bucket.
 */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags, flagValue } from "./lib/cli-flags.ts";
import { closurePlan, planClosesNone, stripClaimLabels, closeRowsExit, LIVE_SETTLE_DEPS, logRateLimit, fileVerifyRowsFor, liveVerifyEffects, isLivePullRequest, pullRequestNotRowLine }
  from "./close-rows-for-merged-pr.ts";
import type { BuildRow } from "./verify-row.types.ts";
import { settleClosedStatus } from "./settle-closed-status.ts";
import type { Refusal } from "./settle-closed-status.types.ts";
import { readMergedPullRequests } from "./ticket-port/rows-since.ts";
import { rows } from "./plugins/rows.ts";
import type { LabelledRow } from "./index.types.ts";
import type { ClosesNonePlan } from "./close-rows-for-merged-pr/closure-plan.types.ts";
import type { ClosingRead, ClosesNoneSweepFacts, ClosedRowCommentInput, CloseOnePrDependencies, CloseReadArguments, CloseRowsArguments, CloseSweptRowInput, ClosingRowBuild, FailedAttempt, MergedPr, OwnRowPlan, Pause, PlannedPr, ReadAttempt, StripAndSettleDependencies, StripAndSettleInput, SweepExitInput, SweepExitReport, SweepOutcome, VerifyRowsOfPrOptions } from "./close-rows-sweep.types.ts";

/**
 * A failed lookup exits 2, which is inconclusive and never fine. Exit 3 names the rows whose Status did not move, so a board still showing them live is never reported done.
 */
export const EXIT = { DONE: 0, COULD_NOT_CLOSE: 1, CANNOT_ASK: 2, STATUS_NOT_MOVED: 3 };
/**
 * Sized to survive a temporary loss of the push trigger, not a permanent one: a PR merged in a long quiet gap is caught by the next push.
 */
export const DEFAULT_WINDOW_MINUTES = 45;

/**
 * The code host's own runner for every call this file makes; each answer is trimmed, as the spawn this replaced trimmed it.
 * @param commandArguments the arguments of one gh call
 */
const gh = (commandArguments: string[]) => rows().runnerWith({})(commandArguments).trim();

/** The merged-PR read is tried this many times in all when GitHub answers a transient 5xx, since one 502 on it once failed the job. */
export const MERGED_READ_ATTEMPTS = 3;

/**
 * Waits synchronously, since main is synchronous; a retry that returned at once would meet the same 502.
 * @param ms the wait in milliseconds
 */
const sleepMs = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Only a 5xx can change on a second read: a 4xx is the request itself, and asking again gets the same answer. */
const TRANSIENT_5XX = /\bHTTP 5\d\d\b/;

/**
 * Runs the sweep, reading the rate limit before and after it, since the saving is a property of the row's whole cost.
 * It runs on each push to main, not on a schedule, because GitHub disables scheduled workflows after 60 days of inactivity.
 * Every line says SWEEP, so a sweep that does all the work shows that the pull_request trigger has degraded.
 */
export function main() {
  refuseUnknownFlags(["--window"], { entry: import.meta.url, command: "node packages/agent-org/src/close-rows-sweep.ts" });
  const repository = repositoryOrExit();
  const windowMinutes = Number(flagValue(process.argv, "window") ?? DEFAULT_WINDOW_MINUTES);
  logRateLimit("before sweep (push)");
  const prs = mergedPrsOrExit(repository, windowMinutes);
  if (prs.length === 0) {
    console.log(`SWEEP: no PRs merged into main in the last ${windowMinutes}m.`);
    exitAfterSweep(EXIT.DONE);
  }
  sweepPrsAndExit(prs, repository, windowMinutes);
}

function repositoryOrExit(): string {
  const repository = process.env.GITHUB_REPOSITORY;
  if (!repository) {
    console.error("CANNOT ASK: GITHUB_REPOSITORY is unset, so there is no repo to sweep.");
    process.exit(EXIT.CANNOT_ASK);
  }
  return repository;
}

function mergedPrsOrExit(repository: string, windowMinutes: number): MergedPr[] {
  try {
    return isRetryTransientOn() ? readWithRetry(() => mergedPrsInWindow(repository, windowMinutes)) : mergedPrsInWindow(repository, windowMinutes);
  } catch (error) {
    console.error(`CANNOT ASK: listing merged PRs failed -- ${Error.isError(error) ? error.message : error}`);
    return exitAfterSweep(EXIT.CANNOT_ASK);
  }
}

function sweepPrsAndExit(prs: MergedPr[], repository: string, windowMinutes: number): void {
  console.log(`SWEEP: ${prs.length} PR(s) merged into main in the last ${windowMinutes}m: `
    + `${prs.map((p) => p.number).join(" ")}`);
  const outcomes = prs.map(({ number }) => closeOnePr(number, repository));
  const { code, lines } = sweepExit({
    failed: outcomes.flatMap((o) => o.failed), unsettled: outcomes.flatMap((o) => o.unsettled), lost: outcomes.flatMap((o) => o.lost ?? []) });
  for (const line of lines) console.error(line);
  exitAfterSweep(code);
}

/**
 * Every exit pairs with the "before sweep" reading, so the two reads bracket the whole run.
 * @param code the exit code
 */
function exitAfterSweep(code: number): never {
  logRateLimit("after sweep (push)");
  process.exit(code);
}

/**
 * The sweep's exit: the same decision the immediate path takes, imported rather than restated, with the sweep's log prefix.
 * A lost verify row is a build whose reading the epic never learns, so it fails the sweep; the job is idempotent, so a re-run files it.
 * @param outcome the rows the sweep could not close, the Status refusals and the lost verify rows
 * @param outcome.failed the rows that failed to close
 * @param outcome.unsettled the refusal for each closed row whose Status did not move
 * @param outcome.lost the closed builds whose verify row was not filed
 */
export function sweepExit(outcome: SweepExitInput): SweepExitReport {
  const exit = closeRowsExit(outcome, "SWEEP");
  const lost = outcome.lost ?? [];
  if (lost.length === 0) return exit;
  const line = `SWEEP: no verify row for ${lost.length} closed build row(s): ${lost.map((n) => `#${n}`).join(" ")} -- the job is idempotent, so a re-run files it.`;
  return { code: exit.code === EXIT.DONE ? EXIT.COULD_NOT_CLOSE : exit.code, lines: [...exit.lines, line] };
}

/**
 * Resolves and acts on ONE merged PR's closing plan. The plan is imported from close-rows-for-merged-pr.ts, never re-derived, so the sweep and the immediate path cannot disagree.
 * It is split out of main to keep its complexity within this repo's ESLint budget. A row the sweep could not read is named and fails the sweep, never counted as closed.
 * A row reopened after this PR merged is left alone and reported, never silently dropped.
 * @param number the merged PR's number
 * @param repository the repository as owner/name
 * @param deps the effects to inject, each optional
 * @param deps.strip removes the claim labels of a row the sweep closed or found closed
 * @param deps.settle settles a row's Status and returns the refusal for any that did not move
 * @param deps.verify the effects that file a verify row, the live ones when absent
 * @returns rows that could not be closed, the refusal for each closed row whose Status did not move, rows left alone because they were reopened after this PR merged -- all empty on success -- and, only when there are some, the closed builds whose verify row could not be filed
 */
export function closeOnePr(number: number, repository: string, { strip = stripClaimLabels,
  settle = (n: number) => settleClosedStatus(n, LIVE_SETTLE_DEPS), verify }: CloseOnePrDependencies = {}): SweepOutcome {
  const read = readClosingRowsOrNull(number, repository);
  if (read === null) return { failed: [number], unsettled: [], skipped: [] };
  return closeReadPr({ number, repo: repository, read, strip, settle, verify });
}

function readClosingRowsOrNull(number: number, repository: string): ClosingRead | null {
  try {
    return readClosingRows(number, repository);
  } catch (error) {
    console.log(`SWEEP: #${number} CANNOT ASK -- ${Error.isError(error) ? error.message : error}`);
    return null;
  }
}

function closeReadPr({ number, repo: repository, read, strip, settle, verify }: CloseReadArguments): SweepOutcome {
  const planned = planOfMergedPr(number, repository, read);
  if (planned === null) return noClosingReferencesOutcome(number);
  const unsettled = settleAlreadyClosed(planned.plan.already, repository, { strip, settle });
  const skipped = skippedRowsOf(planned.plan.skip, number);
  const failed = closeRowsOfPr({ number, repo: repository, sha: read.sha, planned, strip, settle, unsettled });
  const lost = fileVerifyRows([...planned.plan.close.map((row) => row.number).filter((n) => !failed.includes(n)), ...planned.plan.already.map((row) => row.number)],
    { pr: String(number), mergedAt: read.prMergedAt, builds: read.builds, effects: verify ?? liveVerifyEffects(repository), leftover: planned.leftover });
  return { failed, unsettled, skipped, ...(lost.length > 0 ? { lost } : {}) };
}

function planOfMergedPr(number: number, repository: string, read: ClosingRead): PlannedPr | null {
  const { issues, builds, prMergedAt, headRefName, prBody } = read;
  const plan = closurePlan(issues, { prMergedAt });
  if (!plan.none) return { plan, unreadable: [], leftover: undefined };
  const own = closesNoneOwnRowPlan({ number, repo: repository, prMergedAt, headRefName, prBody }, builds);
  if (own === null) return null;
  return { plan: own.plan, unreadable: own.unreadable, leftover: own.leftover };
}

function noClosingReferencesOutcome(number: number): SweepOutcome {
  console.log(`SWEEP: #${number} declared NO closing references.`);
  return { failed: [], unsettled: [], skipped: [] };
}

function skippedRowsOf(skip: MergedPr[], number: number): number[] {
  return skip.map(({ number: rowNumber }) => {
    console.log(`SWEEP: #${rowNumber} SKIPPED -- reopened after PR #${number} merged; left alone (#1877).`);
    return rowNumber;
  });
}

function closeRowsOfPr({ number, repo: repository, sha, planned, strip, settle, unsettled }: CloseRowsArguments): number[] {
  const failed = [...planned.unreadable];
  for (const { number: rowNumber, labels } of planned.plan.close) {
    if (!didCloseSweptRow({ number, repo: repository, rowNumber, sha, leftover: planned.leftover })) {
      failed.push(rowNumber);
      continue;
    }
    unsettled.push(...stripAndSettle({ rowNumber, labels, repo: repository, strip, settle }));
  }
  return failed;
}

function didCloseSweptRow({ number, repo: repository, rowNumber, sha, leftover }: CloseSweptRowInput): boolean {
  const sentence = closedRowComment({ number, sha, rowNumber, leftover });
  try {
    rows().closeCompletedRow({ repo: repository, row: rowNumber, comment: sentence, run: gh });
    return didNoteClosed(`SWEEP: #${rowNumber} CLOSED (PR #${number}, merge ${sha}) -- the immediate trigger missed this.`);
  } catch (error) {
    console.log(`SWEEP: #${rowNumber} COULD NOT CLOSE -- ${Error.isError(error) ? error.message : error}`);
    return false;
  }
}

function didNoteClosed(line: string): true {
  console.log(line);
  return true;
}

function closedRowComment({ number, sha, rowNumber, leftover }: ClosedRowCommentInput): string {
  const declaration = leftover?.number === rowNumber ? "`Closes: none` with a reason that names this row as the PR's own (a11ign/agent-org#750)" : `\`Closes #${rowNumber}\``;
  return `Closed by the pipeline's sweep: PR #${number} merged as \`${sha}\` and declared `
    + `${declaration}, but the immediate pull_request:closed trigger did not fire for it (#394).\n\n`
    + `If the work did not land, reopen and say so on the row: \`git show ${sha}\` is what actually `
    + "merged.";
}

/**
 * Files the verify row of each closed build, through the same fileVerifyRowsFor the dispatch path calls, printed as SWEEP lines.
 * The dispatch path files verify rows only on a manual dispatch, while trunk.yml runs this sweep on every merge, so the sweep files them too.
 * A PR with no merge time files nothing: a closed row whose reading it cannot place is NOT CHECKED, never "has none".
 * @param closed the numbers of the closed build rows
 * @param options the PR's facts and the effects of the verify row
 * @param options.pr the PR's number as text
 * @param options.mergedAt when the PR merged, null when it was not read
 * @param options.builds the build rows by row number, null where unread
 * @param options.effects the effects that file the verify row
 * @param options.leftover the row a Closes: none reason names, when the PR has one
 * @returns the closed builds with a live reading whose verify row could not be filed
 */
function fileVerifyRows(closed: number[], { pr, mergedAt, builds, effects, leftover }: VerifyRowsOfPrOptions): number[] {
  if (closed.length === 0) return [];
  if (mergedAt === null) {
    console.log(`SWEEP: PR #${pr} merge time was not read, so ${closed.map((n) => `#${n}`).join(" ")} NOT CHECKED for a verify row.`);
    return [];
  }
  return fileVerifyRowsFor(closed, { prNumber: pr, mergedAt, ...(leftover ? { leftover } : {}) }, { read: (n) => builds.get(n) ?? null, effects, say: (line) => console.log(`SWEEP: ${line}`) });
}

/**
 * The sweep's reading of a `Closes: none` that names the PR's own row, the row the branch was built for: it is weighed with the dispatch path's own planClosesNone.
 * It reads only that reason; the dispatch path's body fallback is not part of it. Null when the PR names no row of its own or names one nobody holds, which is logged and left alone.
 * @param pr the merged pull request as the sweep read it
 * @param pr.number the PR's number
 * @param pr.repo the repository as owner/name
 * @param pr.prMergedAt when the PR merged, null when unread
 * @param pr.headRefName the PR's branch name, null when unread
 * @param pr.prBody the PR's body
 * @param builds the build rows read so far, kept for the verify row
 */
function closesNoneOwnRowPlan({ number, repo: repository, prMergedAt, headRefName, prBody }: ClosesNoneSweepFacts,
  builds: Map<number, BuildRow | null>): OwnRowPlan | null {
  const own = planClosesNone({ prMergedAt, prBody, headRefName, prRepo: repository, rowsRepo: repository }, declaredRowLookup(repository, builds), (n) => isLivePullRequest(n, repository));
  if (own.kind !== "plan") return noteNoRowToClose(number, own);
  console.log(`SWEEP: #${number} GitHub resolved NO closing reference, but its \`Closes: none\` reason names #${own.leftover.number}, the row this branch was built for.`);
  for (const n of own.unreadable) console.log(`SWEEP: #${n} COULD NOT BE READ -- declared, not closed.`);
  return { plan: own.plan, leftover: own.leftover, unreadable: own.unreadable };
}

function noteNoRowToClose(number: number, own: ClosesNonePlan): null {
  if (own.kind === "pull-request") console.log(pullRequestNotRowLine("SWEEP", own.number));
  else if (own.kind === "unclaimed") console.log(`SWEEP: #${number}'s \`Closes: none\` names #${own.number}, which is open and not claimed -- nobody holds it, so it is left (a11ign/agent-org#750).`);
  return null;
}

function declaredRowLookup(repository: string, builds: Map<number, BuildRow | null>) {
  return (rowNumber: number) => {
    try {
      return declaredRowOf(repository, rowNumber, builds);
    } catch (error) {
      console.log(`SWEEP: could not read declared #${rowNumber} -- ${Error.isError(error) ? error.message : error}`);
      return null;
    }
  };
}

function declaredRowOf(repository: string, rowNumber: number, builds: Map<number, BuildRow | null>) {
  const read = rows().declaredBuildRowOf({ repo: repository, number: rowNumber, run: gh });
  if (read === null) return null;
  builds.set(read.row.number, read.build);
  return read.row;
}

/**
 * Strips the claim of, and settles, a row GitHub closed natively before either path ran, and returns the refusal for each row whose Status did not move.
 * GitHub can close a row natively, so its claim is as stale as one this script closes; the settle answer is read, so a Status that did not move is never reported done.
 * It is split out of closeOnePr for its complexity budget.
 * @param already the rows GitHub closed natively, with their labels
 * @param repository the repository as owner/name
 * @param deps the strip and settle effects
 * @param deps.strip removes the claim labels of a row
 * @param deps.settle settles a row's Status
 */
function settleAlreadyClosed(already: LabelledRow[], repository: string, { strip, settle }: StripAndSettleDependencies): Refusal[] {
  const unsettled: Refusal[] = [];
  for (const { number: rowNumber, labels } of already) unsettled.push(...settleAlreadyClosedRow({ rowNumber, labels, repo: repository, strip, settle }));
  return unsettled;
}

function settleAlreadyClosedRow({ rowNumber, labels, repo: repository, strip, settle }: StripAndSettleInput): Refusal[] {
  console.log(`SWEEP: #${rowNumber} ALREADY CLOSED -- left alone.`);
  return stripAndSettle({ rowNumber, labels, repo: repository, strip, settle });
}

function stripAndSettle({ rowNumber, labels, repo: repository, strip, settle }: StripAndSettleInput): Refusal[] {
  strip(rowNumber, labels, { repo: repository, logPrefix: "SWEEP" });
  return settle(rowNumber).refused;
}

/**
 * The merged pull request's closing references in one GraphQL lookup, with the build rows of its verify row kept in builds.
 * The labels travel with the lookup, so one lookup carries both what to close and what to strip; reopenedAt lets a row reopened after the merge be skipped.
 * A row whose title was not returned is null, which is "could not read", never "no reading". Throws when the lookup fails; closeOnePr says so.
 * @param number the merged PR's number
 * @param repository the repository as owner/name
 */
function readClosingRows(number: number, repository: string): ClosingRead {
  const pr = rows().closingRowsOfMergedPull({ repo: repository, number, run: gh });
  return {
    issues: pr.rows.map(({ number: row, state, labels, reopenedAt }) => ({ number: row, state, labels, reopenedAt })),
    builds: buildsOfRows(pr.rows),
    sha: pr.mergeSha ?? "unknown",
    prMergedAt: pr.mergedAt,
    headRefName: pr.headRefName,
    prBody: pr.body,
  };
}

function buildsOfRows(closingRows: ClosingRowBuild[]): Map<number, BuildRow | null> {
  const builds = new Map<number, BuildRow | null>();
  for (const row of closingRows) builds.set(row.number, row.build);
  return builds;
}

/**
 * Reads again on a transient 5xx, at most MERGED_READ_ATTEMPTS times in all. Any other failure is thrown on its first attempt, unchanged.
 * When every attempt fails, the throw names the attempts, so the CANNOT ASK line does not read like one 502 that was never tried twice.
 * @template T
 * @param read the read to attempt
 * @param pause the wait before the next attempt; a test passes a no-op
 */
export function readWithRetry<T>(read: ReadAttempt<T>, pause: Pause = sleepMs): T {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return read();
    } catch (error) {
      noteFailedAttempt({ cause: error, attempt, pause });
    }
  }
}

function noteFailedAttempt({ cause, attempt, pause }: FailedAttempt): void {
  const message = Error.isError(cause) ? cause.message : String(cause);
  if (!TRANSIENT_5XX.test(message)) throw cause;
  if (attempt >= MERGED_READ_ATTEMPTS) throw new Error(`all ${attempt} attempts failed, the last with: ${message}`);
  console.log(`SWEEP: the merged-PR read answered a transient 5xx on attempt ${attempt} of ${MERGED_READ_ATTEMPTS} -- reading again.`);
  pause(attempt * 1000);
}

/**
 * The switch, flag sweep.retryTransient, shipped OFF: CI sets it in the environment of the closeRows job, because a CI runner has no machinery-canary.json to read a flag from.
 * Any value but 1 is today's single read, byte for byte.
 * @param environment the environment to read the switch from
 */
export function isRetryTransientOn(environment: Record<string, string | undefined> = process.env): boolean {
  return environment.SWEEP_RETRY_TRANSIENT === "1";
}

/**
 * Every PR merged into main within the last windowMinutes, read as a connection from GitHub's own list of merged pull requests, never inferred from a commit range.
 * It is not a GitHub search, whose allowance the installation spends. Only merged PRs are listed, so a PR that never merged cannot close its row.
 * @param repository the repository as owner/name
 * @param windowMinutes how far back the merge must be, in minutes
 */
export function mergedPrsInWindow(repository: string, windowMinutes: number): MergedPr[] {
  const since = new Date(Date.now() - windowMinutes * 60_000).toISOString();
  return readMergedPullRequests({ repo: repository, select: "number", run: gh, base: "main", window: { since } }).map((pr) => ({ number: Number(pr.number) }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
