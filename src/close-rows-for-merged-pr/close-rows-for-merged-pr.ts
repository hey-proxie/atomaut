// @ts-check
/**
 * Imports must be relative, never a package specifier: this job runs with `actions/checkout` and no install or build, so a package would resolve to a `dist/` that does not exist.
 * `claim-labels.ts`, `leak-patterns.ts` and `waiting-condition.ts` import nothing, so none of them can be part of a cycle.
 * The token-carrying import of `row-claim.ts` lives here, in an entry point, so the pure modules stay pure.
 * The strip itself lives in `claim-label-strip.ts`, a leaf the work gate can import.
 * The entry guard compares real paths: a bare `file://` comparison misreads a path with a space in it and a symlinked checkout, and reports the module as imported when it was run.
 */

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { scopedStatus } from "../board/board-snapshot.ts";
import { stripClaimLabelsVia } from "../claims/claim-label-strip.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import { moveProjectStatus } from "../row-claim/row-claim-program.ts";
import { readRowsSince } from "../ticket-port/rows-since.ts";
import { applyClosurePlan } from "./apply-closure-plan.ts";
import type { ClosureEffects } from "./apply-closure-plan.types.ts";
import { closeRowsExit,EXIT } from "./close-rows-exit.ts";
import type { CloseAndSayInput, CloseOneOptions, ClosesNoneFacts, ClosesNoneReading, ClosureExitInput, ExecFailure, PlanInput, PlannedPr, RepositoryAndNumber, StripClaimLabelsOptions, UndeclaredPrFacts, VerifyRowsTail } from "./close-rows-for-merged-pr.types.ts";
import { closingComment } from "./closing-comment.ts";
import { planClosesNone, planForMergedPr } from "./closure-plan.ts";
import { isLivePullRequest, liveLookupDeclaredRow, pullRequestNotRowLine } from "./declared-row-lookups.ts";
import { gh } from "./gh.ts";
import { readClosingReferences } from "./merged-pull-reading.ts";
import { declarationLine, liveOrphanEffects, reportOrphanedRow } from "./orphan-row-report.ts";
import { announceBodyPlan } from "./plan-announcement.ts";
import { logRateLimit } from "./rate-limit-reading.ts";
import { prName } from "./row-names.ts";
import { settleClosedStatus } from "./settle-closed-status.ts";
import { codeAfterSweep } from "./sweep-exit.ts";
import { verifyMarker } from "./verify-row.ts";
import type { BuildRow, VerifyEffects } from "./verify-row.types.ts";
import { fileVerifyRowsFor, liveReadBuildRow } from "./verify-row-filing.ts";

export { labelsToStrip } from "../claims/claim-label-strip.ts";
export { closeRowsExit, EXIT } from "./close-rows-exit.ts";
export { closingComment, owedNote } from "./closing-comment.ts";
export { closesNoneOwnRow, closurePlan, declaredRowsFromBody, planClosesNone, planForMergedPr, rowNumberFromBranch } from "./closure-plan.ts";
export type { ClosesNonePlan, ClosureBasis } from "./closure-plan.types.ts";
export { liveOrphanEffects, orphanedRowReport, reportOrphanedRow } from "./orphan-row-report.ts";
export { logRateLimit, rateLimitHeaders, rateLimitLine } from "./rate-limit-reading.ts";
export { fileVerifyRowsFor, liveReadBuildRow, verifyOutcomeLine } from "./verify-row-filing.ts";

/**
 * #1360: THE LIVE SETTLE DEPENDENCIES, DEFINED ONCE. The per-merge path (`liveClosureEffects` below) and the sweep
 * (`close-rows-sweep.ts`'s `closeOnePr`) both settle with these. Measured before this existed: each built its own
 * inline, and dropping `currentStatus` from the sweep's copy left close-rows-sweep, trunk-sweep and close-rows-on-merge
 * at 49 / 0 -- a caller could lose the whole saving silently. `close-rows-on-merge.test.ts` holds both uses.
 * `moveStatus` looks `moveProjectStatus` up when it is called, because `row-claim-program.ts` imports this file back and may not have loaded yet.
 */
export const LIVE_SETTLE_DEPS = Object.freeze({
  moveStatus: (...given: Parameters<typeof moveProjectStatus>) => moveProjectStatus(...given), currentStatus: scopedStatus,
});

/**
 * Closes the rows a merged PR declared, because GitHub does not close them when a bot performs the merge. The reason GitHub skips them is a hypothesis this does not rely on: the close works whether or not it is true.
 * Each outcome is reported as its own: a run that resolved no references must not report success having done nothing, and a row already closed by hand is reported, not skipped.
 * The rate-limit readings bracket the whole dispatch, because a row's saving is a property of its total cost.
 */
export function main(): number {
  refuseUnknownJobFlags();
  const job = repositoryAndNumberOrNull();
  if (job === null) return EXIT.CANNOT_ASK;
  logRateLimit("before sweep (dispatch)");
  return closeRowsOfMergedPr(job);
}

function closeRowsOfMergedPr({ repo, number }: RepositoryAndNumber): number {
  const read = readClosingReferences(repo, number);
  if (typeof read === "number") return read;
  const { issues, sha, prMergedAt, headRefName, prBody } = read;
  const prRef = repo === REPO ? number : `${repo}#${number}`;
  const planned = planOfPr({ issues, prMergedAt, prBody, headRefName, repo, number });
  if (typeof planned === "number") return planned;
  if (planned.plan.none && planned.declared.length === 0) return reportNothingDeclared({ number, prRef, sha, headRefName, prBody });
  announceBodyPlan(number, planned);
  return closePlannedRows({ planned, prRef, sha, prMergedAt });
}

function refuseUnknownJobFlags(): void {
  refuseUnknownFlags([], {
    entry: new URL("../commands/close-rows-for-merged-pr-cli.ts", import.meta.url).href,
    command: "node packages/agent-org/src/commands/close-rows-for-merged-pr-cli.ts <pr-number>",
  });
}

function repositoryAndNumberOrNull(): RepositoryAndNumber | null {
  const repository = process.env.GITHUB_REPOSITORY;
  const number = process.argv.slice(2).find((a) => /^\d+$/.test(a));
  if (!repository || !number) {
    console.error("CANNOT ASK: need GITHUB_REPOSITORY and a PR number.\n"
      + "  node packages/agent-org/src/commands/close-rows-for-merged-pr-cli.ts <pr-number>");
    return null;
  }
  return { repo: repository, number };
}

function planOfPr({ issues, prMergedAt, prBody, headRefName, repo, number }: PlanInput): PlannedPr | number {
  const planned = planForMergedPr({ issues, prMergedAt, prBody: repo === REPO ? prBody : "" }, (n) => liveLookupDeclaredRow(n, REPO));
  const own = planned.plan.none && planned.declared.length === 0 ? readClosesNonePlan({ prMergedAt, prBody, headRefName, repo, number }) : undefined;
  if (typeof own === "number") return own;
  if (own === undefined) return { ...planned, leftover: undefined };
  return { plan: own.plan, basis: "closes-none", declared: [own.leftover.number], unreadable: own.unreadable, leftover: own.leftover };
}

function reportNothingDeclared({ number, prRef, sha, headRefName, prBody }: UndeclaredPrFacts): number {
  console.log(`CLOSE-ROWS: #${number} declared NO closing references. Nothing to close.`);
  reportOrphanedRow({ branch: headRefName, prNumber: prRef, sha, declaration: declarationLine(prBody) }, liveOrphanEffects(REPO));
  return codeAfterSweep(EXIT.DONE);
}

function closePlannedRows({ planned, prRef, sha, prMergedAt }: ClosureExitInput): number {
  const { plan, basis, leftover } = planned;
  const result = applyClosurePlan(plan, { prNumber: prRef, sha, repo: REPO, basis }, liveClosureEffects());
  const { code, lines } = closeRowsExit(result, "CLOSE-ROWS");
  for (const line of lines) console.error(line);
  const closedHere = [...plan.close, ...plan.already].map((row) => row.number).filter((n) => !result.failed.includes(n));
  return codeAfterSweep(verifyRowsExit({ closed: closedHere, prRef, mergedAt: prMergedAt, leftover, code }));
}

/**
 * #4641: THE EXIT THE RUN TAKES AFTER A CLOSE: the verify rows of the rows this merge closed are filed, and
 * a lost verify row turns a clean close into a named failure -- the job is idempotent, so a re-run files it.
 * @param tail the close's tail: the rows closed, the PR's reference and merge instant, the leftover a `Closes: none` named, and the earned exit
 * @param tail.closed the rows this merge closed
 * @param tail.prRef the PR named as its repository sees it
 * @param tail.mergedAt the PR's merge instant, `null` when it could not be read
 * @param tail.leftover the row a `Closes: none` named as its own, when there was one
 * @param tail.code the exit the closure outcome earned
 * @returns the exit the run takes
 */
function verifyRowsExit(tail: VerifyRowsTail): number {
  const lost = tail.mergedAt === null ? [] : fileVerifyRowsFor(tail.closed, { prNumber: tail.prRef, mergedAt: tail.mergedAt, ...(tail.leftover && { leftover: tail.leftover }) },
    { read: (n) => liveReadBuildRow(n, REPO), effects: liveVerifyEffects(REPO), say: (line) => console.log(`CLOSE-ROWS: ${line}`) });
  if (lost.length > 0) console.error(`CLOSE-ROWS: no verify row for ${lost.length} closed build row(s): ${lost.map((n) => `#${n}`).join(" ")} -- the job is idempotent, so a re-run files it.`);
  return tail.code === EXIT.DONE && lost.length > 0 ? EXIT.COULD_NOT_CLOSE : tail.code;
}

/**
 * agent-org#750: GitHub resolved nothing and the body lists no `Closes #N`; a `Closes: none` that names the
 * PR's own row is the last reading. Prints and answers the run's exit code when the reason names a pull request (its number is not
 * a row), says the line for a row that is open and unclaimed (nobody holds it, so it is left), and returns
 * the plan the `Closes: none` names -- the row closes as built, and what the reason left is its leftover.
 * @param pr the merged PR's facts: when it merged, its body and branch, its repository and its number
 * @returns the plan to carry on with, `undefined` when the run keeps the plan it has, or the exit code the run ends with
 */
function readClosesNonePlan(pr: ClosesNoneFacts): ClosesNoneReading | number | undefined {
  const own = planClosesNone({ prMergedAt: pr.prMergedAt, prBody: pr.prBody, headRefName: pr.headRefName, prRepo: pr.repo, rowsRepo: REPO }, (n) => liveLookupDeclaredRow(n, REPO), (n) => isLivePullRequest(n, REPO));
  if (own.kind === "pull-request") {
    console.log(pullRequestNotRowLine("CLOSE-ROWS", own.number));
    return codeAfterSweep(EXIT.DONE);
  }
  if (own.kind === "unclaimed") {
    console.log(`CLOSE-ROWS: #${pr.number}'s \`Closes: none\` names #${own.number}, which is open and not claimed -- nobody holds it, so it is left (agent-org#750).`);
    return undefined;
  }
  return own.kind === "plan" ? { plan: own.plan, leftover: own.leftover, unreadable: own.unreadable } : undefined;
}

/**
 * THE LIVE EFFECTS, NAMED IN ONE PLACE (#1400). `main()` passes these; a test passes its own. `didCloseOneRow` is
 * `gh issue close`, `stripClaimLabels` is `gh issue edit`, and `settle` moves a Project 2 Status.
 * @returns
 */
export function liveClosureEffects(): ClosureEffects {
  return {
    closeOne: didCloseOneRow, strip: stripClaimLabels,
    settle: (n: number) => settleClosedStatus(n, LIVE_SETTLE_DEPS),
  };
}

/**
 * Closes one row with the standard sentence. Returns whether it succeeded -- never throws, so the caller
 * can decide what to do next (and, for #754, whether the label strip below should even be attempted).
 * #2202: `owedBy` names the sessions still owing an answer on this row, and the closing comment says so IN THE
 * SAME ACT as the close -- the row's own record that the question survived it and who still owes it.
 * @param rowNumber the row to close
 * @param given the pull request, its merge, the repository, the sessions still owing an answer, and the basis
 * @param given.prNumber the pull request's number
 * @param given.sha the merge's commit sha
 * @param given.repo the repository the row is in
 * @param given.owedBy the sessions still owing an answer on this row
 * @param given.basis whose word the closure is made on
 * @returns whether the row closed
 */
function didCloseOneRow(rowNumber: number, { prNumber, sha, repo, owedBy = [], basis = "github" }: CloseOneOptions): boolean {
  const sentence = closingComment(rowNumber, { prNumber, sha, owedBy, basis });
  try {
    return didCloseAndSay({ rowNumber, prNumber, sha, repo, sentence, basis });
  } catch (error) {
    console.log(`CLOSE-ROWS: #${rowNumber} COULD NOT CLOSE -- ${Error.isError(error) ? error.message : error}`);
    return false;
  }
}

function didCloseAndSay({ rowNumber, prNumber, sha, repo, sentence, basis }: CloseAndSayInput): boolean {
  rows().closeCompletedRow({ repo, row: rowNumber, comment: sentence, run: gh });
  console.log(`CLOSE-ROWS: #${rowNumber} CLOSED${basis === "body" ? " FROM THE BODY'S DECLARATION" : (basis === "closes-none" ? " FROM A `Closes: none` THAT NAMES IT" : "")} (PR ${prName(prNumber)}, merge ${sha}).`);
  return true;
}

/**
 * #754: strips the row's claim labels IN THE SAME ACT as the close, right after it succeeds -- not a
 * second pass, which is a second thing to remember and the whole reason `audit`'s DEBRIS finding kept
 * coming back. A label-removal failure must NEVER prevent or roll back the close (the close is the point;
 * a row that closed with a stale label is strictly better than one left open because a label edit failed),
 * so this never throws -- it only reports. EXPORTED so `close-rows-sweep.ts`'s backstop path can call
 * the identical decision rather than re-deriving it -- that file's own header names the rule this follows:
 * "a second copy of that decision is the exact 'fact stated twice' shape this repo keeps paying for."
 * @param rowNumber the row whose claim labels are stripped
 * @param labels the labels the row carries
 * @param options the repository the row is claimed in, and the log prefix
 * @param options.repo the repository the row is claimed in
 * @param options.logPrefix the immediate path logs `CLOSE-ROWS:`, the sweep logs `SWEEP:` -- callers
 *   must stay distinguishable in the log, the same reason close-rows-sweep.ts's own header gives for
 *   never reusing `CLOSE-ROWS:` itself: which path did the work is a fact about the pipeline's health.
 */
export function stripClaimLabels(rowNumber: number, labels: string[], options: StripClaimLabelsOptions) {
  const { repo, logPrefix = "CLOSE-ROWS" } = options;
  stripClaimLabelsVia(rowNumber, labels, { repo, gh, say: (line) => console.log(line), logPrefix });
}

/**
 * How many of the newest rows (open and closed) the verify-row lookup reads: two pages of a hundred. A verify row older than that is not seen, which is the price: the lookup exists for the re-run of a close that already filed one, and that row is as new as the merge.
 */
const VERIFY_ROW_WINDOW = 200;

/**
 * The live effects of the verify row, named in one place for the reason `liveClosureEffects` gives. Each is the platform's own act
 * (`gh issue create`, `--add-blocked-by`, the sub-issues API); boarding is `row-file --board=`, which refuses a row with no Region, and that refusal is returned, not hidden.
 * The verify row is found among the newest rows, not by a GitHub search, because a search spent the installation's allowance; a read that fails throws, so nothing is filed on it.
 * @param repository the repository the rows are in
 * @returns the effects the verify row performs
 */
export function liveVerifyEffects(repository: string): VerifyEffects {
  return {
    findExisting: (build) => existingVerifyRow(repository, build),
    create: (plan) => rows().fileRowInMilestone({ repo: repository, title: plan.title, body: plan.body, labels: plan.labels, milestone: plan.milestone, run: gh }),
    blockBy: (child, build) => addBlockedByEdge(repository, child, build),
    addSubIssue: (child, parent) => addSubIssueOf(repository, child, parent),
    board: (child) => boardOrSay(child),
  };
}

function existingVerifyRow(repository: string, build: BuildRow): number | null {
  const found = readRowsSince({ run: gh, ask: { kind: "issues", states: ["OPEN", "CLOSED"], orderBy: "CREATED_AT", repo: repository, select: "number body", newest: VERIFY_ROW_WINDOW } });
  return found.find((row) => String(row.body ?? "").includes(verifyMarker(build.number)))?.number ?? null;
}

function addBlockedByEdge(repository: string, child: number, build: number): void {
  rows().addBlockedByEdge({ repo: repository, row: child, blocker: build, run: gh });
}

function addSubIssueOf(repository: string, child: number, parent: number): void {
  rows().addSubIssueTo({ repo: repository, parent, child, run: gh });
}

function boardOrSay(child: number): string | null {
  try {
    execFileSync(process.execPath, [fileURLToPath(new URL("../commands/row-file-cli.ts", import.meta.url)), `--board=${child}`], { encoding: "utf8", stdio: "pipe" });
    return null;
  } catch (error) {
    const said = (error as ExecFailure);
    return (said.stderr || said.stdout || said.message).trim().split("\n", 1)[0];
  }
}
