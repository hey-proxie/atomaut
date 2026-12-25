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
import { closurePlan, planClosesNone, stripClaimLabels, closeRowsExit, LIVE_SETTLE_DEPS, logRateLimit, fileVerifyRowsFor, liveVerifyEffects, liveIsPullRequest, pullRequestNotRowLine }
  from "./close-rows-for-merged-pr.ts";
import type { BuildRow, VerifyEffects } from "./verify-row.ts";
import { settleClosedStatus } from "./settle-closed-status.ts";
import { readMergedPullRequests } from "./ticket-port/rows-since.ts";
import { rows } from "./plugins/rows.ts";

export type Refusal = import("./settle-closed-status.ts").Refusal;
export type SettleOutcome = import("./settle-closed-status.ts").SettleOutcome;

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
 * @param args the arguments of one gh call
 */
const gh = (args: string[]) => rows().runnerWith({})(args).trim();

/** The merged-PR read is tried this many times in all when GitHub answers a transient 5xx, since one 502 on it once failed the job. */
export const MERGED_READ_ATTEMPTS = 3;

/**
 * Waits synchronously, since main is synchronous; a retry that returned at once would meet the same 502.
 * @param ms the wait in milliseconds
 */
const sleepMs = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Only a 5xx can change on a second read: a 4xx is the request itself, and asking again gets the same answer. */
const TRANSIENT_5XX = /\bHTTP 5\d\d\b/;

/** Where a refused verify row is said: `closeOnePr`'s second result, present ONLY when a build with a live reading got no verify row (so the exit says so). */
export type SweepOutcome = { failed: number[]; unsettled: Refusal[]; skipped: number[]; lost?: number[]; };

/**
 * Runs the sweep, reading the rate limit before and after it, since the saving is a property of the row's whole cost.
 * It runs on each push to main, not on a schedule, because GitHub disables scheduled workflows after 60 days of inactivity.
 * Every line says SWEEP, so a sweep that does all the work shows that the pull_request trigger has degraded.
 */
export function main() {
  refuseUnknownFlags(["--window"], { entry: import.meta.url, command: "node packages/agent-org/src/close-rows-sweep.ts" });
  const repo = repoOrExit();
  const windowMinutes = Number(flagValue(process.argv, "window") ?? DEFAULT_WINDOW_MINUTES);
  logRateLimit("before sweep (push)");
  const prs = mergedPrsOrExit(repo, windowMinutes);
  if (prs.length === 0) {
    console.log(`SWEEP: no PRs merged into main in the last ${windowMinutes}m.`);
    exitAfterSweep(EXIT.DONE);
  }
  sweepPrsAndExit(prs, repo, windowMinutes);
}

function repoOrExit(): string {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) {
    console.error("CANNOT ASK: GITHUB_REPOSITORY is unset, so there is no repo to sweep.");
    process.exit(EXIT.CANNOT_ASK);
  }
  return repo;
}

function mergedPrsOrExit(repo: string, windowMinutes: number): { number: number; }[] {
  try {
    return retryTransientOn() ? readWithRetry(() => mergedPrsInWindow(repo, windowMinutes)) : mergedPrsInWindow(repo, windowMinutes);
  } catch (cause) {
    console.error(`CANNOT ASK: listing merged PRs failed -- ${cause instanceof Error ? cause.message : cause}`);
    return exitAfterSweep(EXIT.CANNOT_ASK);
  }
}

function sweepPrsAndExit(prs: { number: number; }[], repo: string, windowMinutes: number): void {
  console.log(`SWEEP: ${prs.length} PR(s) merged into main in the last ${windowMinutes}m: `
    + `${prs.map((p) => p.number).join(" ")}`);
  const outcomes = prs.map(({ number }) => closeOnePr(number, repo));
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
export function sweepExit(outcome: { failed: number[]; unsettled: Refusal[]; lost?: number[]; }): { code: number; lines: string[]; } {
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
 * @param repo the repository as owner/name
 * @param deps the effects to inject, each optional
 * @param deps.strip removes the claim labels of a row the sweep closed or found closed
 * @param deps.settle settles a row's Status and returns the refusal for any that did not move
 * @param deps.verify the effects that file a verify row, the live ones when absent
 * @returns rows that could not be closed, the refusal for each closed row whose Status did not move, rows left alone because they were reopened after this PR merged -- all empty on success -- and, only when there are some, the closed builds whose verify row could not be filed
 */
export function closeOnePr(number: number, repo: string, { strip = stripClaimLabels,
  settle = (n: number) => settleClosedStatus(n, LIVE_SETTLE_DEPS), verify }: {
        strip?: typeof stripClaimLabels;
        settle?: (n: number) => SettleOutcome; verify?: VerifyEffects;
    } = {}): SweepOutcome {
  const read = readClosingRowsOrNull(number, repo);
  if (read === null) return { failed: [number], unsettled: [], skipped: [] };
  return closeReadPr({ number, repo, read, strip, settle, verify });
}

type ClosingRead = ReturnType<typeof readClosingRows>;
type PlannedPr = { plan: ReturnType<typeof closurePlan>; unreadable: number[]; leftover: { number: number; reason: string; } | undefined; };
type CloseReadArgs = { number: number; repo: string; read: ClosingRead; strip: typeof stripClaimLabels; settle: (n: number) => SettleOutcome; verify?: VerifyEffects; };
type CloseRowsArgs = { number: number; repo: string; sha: string; planned: PlannedPr; strip: typeof stripClaimLabels; settle: (n: number) => SettleOutcome; unsettled: Refusal[]; };

function readClosingRowsOrNull(number: number, repo: string): ClosingRead | null {
  try {
    return readClosingRows(number, repo);
  } catch (cause) {
    console.log(`SWEEP: #${number} CANNOT ASK -- ${cause instanceof Error ? cause.message : cause}`);
    return null;
  }
}

function closeReadPr({ number, repo, read, strip, settle, verify }: CloseReadArgs): SweepOutcome {
  const planned = planOfMergedPr(number, repo, read);
  if (planned === null) return noClosingReferencesOutcome(number);
  const unsettled = settleAlreadyClosed(planned.plan.already, repo, { strip, settle });
  const skipped = skippedRowsOf(planned.plan.skip, number);
  const failed = closeRowsOfPr({ number, repo, sha: read.sha, planned, strip, settle, unsettled });
  const lost = fileVerifyRows([...planned.plan.close.map((row) => row.number).filter((n) => !failed.includes(n)), ...planned.plan.already.map((row) => row.number)],
    { pr: String(number), mergedAt: read.prMergedAt, builds: read.builds, effects: verify ?? liveVerifyEffects(repo), leftover: planned.leftover });
  return { failed, unsettled, skipped, ...(lost.length > 0 ? { lost } : {}) };
}

function planOfMergedPr(number: number, repo: string, read: ClosingRead): PlannedPr | null {
  const { issues, builds, prMergedAt, headRefName, prBody } = read;
  const plan = closurePlan(issues, { prMergedAt });
  if (!plan.none) return { plan, unreadable: [], leftover: undefined };
  const own = closesNoneOwnRowPlan({ number, repo, prMergedAt, headRefName, prBody }, builds);
  if (own === null) return null;
  return { plan: own.plan, unreadable: own.unreadable, leftover: own.leftover };
}

function noClosingReferencesOutcome(number: number): SweepOutcome {
  console.log(`SWEEP: #${number} declared NO closing references.`);
  return { failed: [], unsettled: [], skipped: [] };
}

function skippedRowsOf(skip: { number: number; }[], number: number): number[] {
  return skip.map(({ number: rowNumber }) => {
    console.log(`SWEEP: #${rowNumber} SKIPPED -- reopened after PR #${number} merged; left alone (#1877).`);
    return rowNumber;
  });
}

function closeRowsOfPr({ number, repo, sha, planned, strip, settle, unsettled }: CloseRowsArgs): number[] {
  const failed = [...planned.unreadable];
  for (const { number: rowNumber, labels } of planned.plan.close) {
    if (!closeSweptRow({ number, repo, rowNumber, sha, leftover: planned.leftover })) {
      failed.push(rowNumber);
      continue;
    }
    unsettled.push(...stripAndSettle({ rowNumber, labels, repo, strip, settle }));
  }
  return failed;
}

function closeSweptRow({ number, repo, rowNumber, sha, leftover }: { number: number; repo: string; rowNumber: number; sha: string; leftover: PlannedPr["leftover"]; }): boolean {
  const sentence = closedRowComment({ number, sha, rowNumber, leftover });
  try {
    rows().closeCompletedRow({ repo, row: rowNumber, comment: sentence, run: gh });
    return noteClosed(`SWEEP: #${rowNumber} CLOSED (PR #${number}, merge ${sha}) -- the immediate trigger missed this.`);
  } catch (cause) {
    console.log(`SWEEP: #${rowNumber} COULD NOT CLOSE -- ${cause instanceof Error ? cause.message : cause}`);
    return false;
  }
}

function noteClosed(line: string): true {
  console.log(line);
  return true;
}

function closedRowComment({ number, sha, rowNumber, leftover }: { number: number; sha: string; rowNumber: number; leftover: PlannedPr["leftover"]; }): string {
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
 * @param options.leftover.number that row's number
 * @param options.leftover.reason the reason the PR gives for it
 * @returns the closed builds with a live reading whose verify row could not be filed
 */
function fileVerifyRows(closed: number[], { pr, mergedAt, builds, effects, leftover }: { pr: string; mergedAt: string | null; builds: Map<number, BuildRow | null>; effects: VerifyEffects; leftover?: { number: number; reason: string; }; }): number[] {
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
function closesNoneOwnRowPlan({ number, repo, prMergedAt, headRefName, prBody }: { number: number; repo: string; prMergedAt: string | null; headRefName: string | null; prBody: string; },
  builds: Map<number, BuildRow | null>): { plan: ReturnType<typeof closurePlan>; leftover: { number: number; reason: string; }; unreadable: number[]; } | null {
  const own = planClosesNone({ prMergedAt, prBody, headRefName, prRepo: repo, rowsRepo: repo }, declaredRowLookup(repo, builds), (n) => liveIsPullRequest(n, repo));
  if (own.kind !== "plan") return noteNoRowToClose(number, own);
  console.log(`SWEEP: #${number} GitHub resolved NO closing reference, but its \`Closes: none\` reason names #${own.leftover.number}, the row this branch was built for.`);
  for (const n of own.unreadable) console.log(`SWEEP: #${n} COULD NOT BE READ -- declared, not closed.`);
  return { plan: own.plan, leftover: own.leftover, unreadable: own.unreadable };
}

function noteNoRowToClose(number: number, own: import("./close-rows-for-merged-pr.ts").ClosesNonePlan): null {
  if (own.kind === "pull-request") console.log(pullRequestNotRowLine("SWEEP", own.number));
  if (own.kind === "unclaimed") console.log(`SWEEP: #${number}'s \`Closes: none\` names #${own.number}, which is open and not claimed -- nobody holds it, so it is left (a11ign/agent-org#750).`);
  return null;
}

function declaredRowLookup(repo: string, builds: Map<number, BuildRow | null>) {
  return (rowNumber: number) => {
    try {
      return declaredRowOf(repo, rowNumber, builds);
    } catch (cause) {
      console.log(`SWEEP: could not read declared #${rowNumber} -- ${cause instanceof Error ? cause.message : cause}`);
      return null;
    }
  };
}

function declaredRowOf(repo: string, rowNumber: number, builds: Map<number, BuildRow | null>) {
  const read = rows().declaredBuildRowOf({ repo, number: rowNumber, run: gh });
  if (read === null) return null;
  builds.set(read.row.number, read.build);
  return read.row;
}

/**
 * Strips the claim of, and settles, a row GitHub closed natively before either path ran, and returns the refusal for each row whose Status did not move.
 * GitHub can close a row natively, so its claim is as stale as one this script closes; the settle answer is read, so a Status that did not move is never reported done.
 * It is split out of closeOnePr for its complexity budget.
 * @param already the rows GitHub closed natively, with their labels
 * @param repo the repository as owner/name
 * @param deps the strip and settle effects
 * @param deps.strip removes the claim labels of a row
 * @param deps.settle settles a row's Status
 */
function settleAlreadyClosed(already: { number: number; labels: string[]; }[], repo: string, { strip, settle }: { strip: typeof stripClaimLabels; settle: (n: number) => SettleOutcome; }): Refusal[] {
  const unsettled: Refusal[] = [];
  for (const { number: rowNumber, labels } of already) unsettled.push(...settleAlreadyClosedRow({ rowNumber, labels, repo, strip, settle }));
  return unsettled;
}

function settleAlreadyClosedRow({ rowNumber, labels, repo, strip, settle }: { rowNumber: number; labels: string[]; repo: string; strip: typeof stripClaimLabels; settle: (n: number) => SettleOutcome; }): Refusal[] {
  console.log(`SWEEP: #${rowNumber} ALREADY CLOSED -- left alone.`);
  return stripAndSettle({ rowNumber, labels, repo, strip, settle });
}

function stripAndSettle({ rowNumber, labels, repo, strip, settle }: { rowNumber: number; labels: string[]; repo: string; strip: typeof stripClaimLabels; settle: (n: number) => SettleOutcome; }): Refusal[] {
  strip(rowNumber, labels, { repo, logPrefix: "SWEEP" });
  return settle(rowNumber).refused;
}

/**
 * The merged pull request's closing references in one GraphQL lookup, with the build rows of its verify row kept in builds.
 * The labels travel with the lookup, so one lookup carries both what to close and what to strip; reopenedAt lets a row reopened after the merge be skipped.
 * A row whose title was not returned is null, which is "could not read", never "no reading". Throws when the lookup fails; closeOnePr says so.
 * @param number the merged PR's number
 * @param repo the repository as owner/name
 */
function readClosingRows(number: number, repo: string) {
  const pr = rows().closingRowsOfMergedPull({ repo, number, run: gh });
  return {
    issues: pr.rows.map(({ number: row, state, labels, reopenedAt }) => ({ number: row, state, labels, reopenedAt })),
    builds: buildsOfRows(pr.rows),
    sha: pr.mergeSha ?? "unknown",
    prMergedAt: pr.mergedAt,
    headRefName: pr.headRefName,
    prBody: pr.body,
  };
}

function buildsOfRows(closingRows: { number: number; build: BuildRow | null; }[]): Map<number, BuildRow | null> {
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
export function readWithRetry<T>(read: () => T, pause: (ms: number) => void = sleepMs): T {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return read();
    } catch (cause) {
      noteFailedAttempt({ cause, attempt, pause });
    }
  }
}

function noteFailedAttempt({ cause, attempt, pause }: { cause: unknown; attempt: number; pause: (ms: number) => void }): void {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (!TRANSIENT_5XX.test(message)) throw cause;
  if (attempt >= MERGED_READ_ATTEMPTS) throw new Error(`all ${attempt} attempts failed, the last with: ${message}`);
  console.log(`SWEEP: the merged-PR read answered a transient 5xx on attempt ${attempt} of ${MERGED_READ_ATTEMPTS} -- reading again.`);
  pause(attempt * 1000);
}

/**
 * The switch, flag sweep.retryTransient, shipped OFF: CI sets it in the environment of the closeRows job, because a CI runner has no machinery-canary.json to read a flag from.
 * Any value but 1 is today's single read, byte for byte.
 * @param env the environment to read the switch from
 */
export function retryTransientOn(env: Record<string, string | undefined> = process.env): boolean {
  return env.SWEEP_RETRY_TRANSIENT === "1";
}

/**
 * Every PR merged into main within the last windowMinutes, read as a connection from GitHub's own list of merged pull requests, never inferred from a commit range.
 * It is not a GitHub search, whose allowance the installation spends. Only merged PRs are listed, so a PR that never merged cannot close its row.
 * @param repo the repository as owner/name
 * @param windowMinutes how far back the merge must be, in minutes
 */
export function mergedPrsInWindow(repo: string, windowMinutes: number): { number: number; }[] {
  const since = new Date(Date.now() - windowMinutes * 60_000).toISOString();
  return readMergedPullRequests({ repo, select: "number", run: gh, base: "main", window: { since } }).map((pr) => ({ number: Number(pr.number) }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
