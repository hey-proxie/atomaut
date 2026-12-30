// @ts-check
/**
 * Imports are relative, never the package specifier, because this job runs with actions/checkout and nothing else.
 * Running it twice against the same window closes nothing twice: the common outcome is ALREADY CLOSED, closurePlan's own already bucket.
 */

import { closeRowsExit, fileVerifyRowsFor, LIVE_SETTLE_DEPS, liveVerifyEffects, logRateLimit, stripClaimLabels } from "./close-rows-for-merged-pr.ts";
import type { ClosedRowCommentInput, CloseOnePrDependencies, CloseReadArguments, CloseRowsArguments, CloseSweptRowInput, SweepExitInput, SweepExitReport, SweepOutcome, VerifyRowsOfPrOptions } from "./close-rows-sweep.types.ts";
import { planOfMergedPr } from "./close-rows-sweep/closing-plan.ts";
import { readClosingRowsOrNull } from "./close-rows-sweep/closing-read.ts";
import { gh } from "./close-rows-sweep/code-host-call.ts";
import { isRetryTransientOn, mergedPrsInWindow, readWithRetry } from "./close-rows-sweep/merged-pull-window.ts";
import type { MergedPr } from "./close-rows-sweep/merged-pull-window.types.ts";
import { settleAlreadyClosed, stripAndSettle } from "./close-rows-sweep/strip-and-settle.ts";
import { flagValue, refuseUnknownFlags } from "./lib/cli-flags.ts";
import { rows } from "./plugins/rows.ts";
import { settleClosedStatus } from "./settle-closed-status.ts";

/**
 * A failed lookup exits 2, which is inconclusive and never fine. Exit 3 names the rows whose Status did not move, so a board still showing them live is never reported done.
 */
export const EXIT = { DONE: 0, COULD_NOT_CLOSE: 1, CANNOT_ASK: 2, STATUS_NOT_MOVED: 3 };

/**
 * Sized to survive a temporary loss of the push trigger, not a permanent one: a PR merged in a long quiet gap is caught by the next push.
 */
export const DEFAULT_WINDOW_MINUTES = 45;

/**
 * Runs the sweep, reading the rate limit before and after it, since the saving is a property of the row's whole cost.
 * It runs on each push to main, not on a schedule, because GitHub disables scheduled workflows after 60 days of inactivity.
 * Every line says SWEEP, so a sweep that does all the work shows that the pull_request trigger has degraded.
 */
export function main() {
  refuseUnknownFlags(["--window"], { entry: new URL("commands/close-rows-sweep-cli.ts", import.meta.url).href, command: "node packages/agent-org/src/commands/close-rows-sweep-cli.ts" });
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

function closeReadPr({ number, repo: repository, read, strip, settle, verify }: CloseReadArguments): SweepOutcome {
  const planned = planOfMergedPr(number, repository, read);
  if (planned === null) return noClosingReferencesOutcome(number);
  const unsettled = settleAlreadyClosed(planned.plan.already, repository, { strip, settle });
  const skipped = skippedRowsOf(planned.plan.skip, number);
  const failed = closeRowsOfPr({ number, repo: repository, sha: read.sha, planned, strip, settle, unsettled });
  const lost = fileVerifyRows([...planned.plan.close.map((row) => row.number).filter((n) => !failed.includes(n)), ...planned.plan.already.map((row) => row.number)],
    { pr: String(number), mergedAt: read.prMergedAt, builds: read.builds, effects: verify ?? liveVerifyEffects(repository), leftover: planned.leftover });
  return { failed, unsettled, skipped, ...(lost.length > 0 && { lost }) };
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
  return fileVerifyRowsFor(closed, { prNumber: pr, mergedAt, ...(leftover && { leftover }) }, { read: (n) => builds.get(n) ?? null, effects, say: (line) => console.log(`SWEEP: ${line}`) });
}
