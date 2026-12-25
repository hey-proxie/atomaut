#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: close the issues a merged PR declared, because a bot merge does not close them itself
/**
 * Imports must be relative, never a package specifier: this job runs with `actions/checkout` and no install or build, so a package would resolve to a `dist/` that does not exist.
 * `claim-labels.ts`, `leak-patterns.ts` and `waiting-condition.ts` import nothing, so none of them can be part of a cycle.
 * The token-carrying import of `row-claim.ts` lives here, in an entry point, so the pure modules stay pure.
 * The strip itself lives in `claim-label-strip.ts`, a leaf the work gate can import.
 * The entry guard compares real paths: a bare `file://` comparison misreads a path with a space in it and a symlinked checkout, and reports the module as imported when it was run.
 */
import { execFileSync } from "node:child_process";
import { settleClosedStatus, type Refusal } from "./settle-closed-status.ts";
import { moveProjectStatus } from "./row-claim.ts";
import { scopedStatus } from "./board/board-snapshot.ts";
import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { labelsToStrip, stripClaimLabelsVia } from "./claims/claim-label-strip.ts";
import { REPO } from "./project/project-identity.ts";
import { rows } from "./plugins/rows.ts";
import { readRowsSince } from "./ticket-port/rows-since.ts";
import { ANSWER_PREFIX } from "./holds/waiting-condition.ts";
import { verifyMarker, type BuildRow, type VerifyEffects } from "./verify-row.ts";
import type { MergedPullClosing } from "./plugins/contracts/code-host-rows-closing.ts";
import { gh } from "./close-rows-for-merged-pr/code-host-call.ts";
import { prName } from "./close-rows-for-merged-pr/row-names.ts";
import { EXIT, closeRowsExit } from "./close-rows-for-merged-pr/close-rows-exit.ts";
import { logRateLimit, rateLimitHeaders, rateLimitLine } from "./close-rows-for-merged-pr/rate-limit-reading.ts";
import { fileVerifyRowsFor, liveReadBuildRow, verifyOutcomeLine } from "./close-rows-for-merged-pr/verify-row-filing.ts";
import { closurePlan, closesNoneOwnRow, declaredRowsFromBody, planClosesNone, planForMergedPr, rowNumberFromBranch } from "./close-rows-for-merged-pr/closure-plan.ts";
import type { ClosesNonePlan, ClosureBasis } from "./close-rows-for-merged-pr/closure-plan.types.ts";
import { declarationLine, liveOrphanEffects, orphanedRowReport, reportOrphanedRow } from "./close-rows-for-merged-pr/orphan-row-report.ts";
import { closingComment, owedNote } from "./close-rows-for-merged-pr/closing-comment.ts";

export { EXIT, closeRowsExit, labelsToStrip, logRateLimit, rateLimitHeaders, rateLimitLine, fileVerifyRowsFor, verifyOutcomeLine, liveReadBuildRow, closurePlan, planForMergedPr, declaredRowsFromBody, planClosesNone, closesNoneOwnRow, rowNumberFromBranch, reportOrphanedRow, liveOrphanEffects, orphanedRowReport, closingComment, owedNote };
export type { ClosureBasis, ClosesNonePlan };

type ClosurePlanRows = { close: { number: number; labels: string[]; }[]; already: { number: number; labels: string[]; }[]; skip?: { number: number; labels: string[]; }[]; owed?: { number: number; session: string; }[]; unreadable?: number[]; };
type ClosureContext = { prNumber: string; sha: string; repo: string; basis?: ClosureBasis; };
type ClosureStep = { owed: { number: number; session: string; }[]; ctx: ClosureContext; effects: ClosureEffects; unsettled: Refusal[]; };
type ClosureResult = { failed: number[]; unsettled: Refusal[]; skipped: number[]; owed: { number: number; session: string; }[]; };
type PlannedPr = { plan: ReturnType<typeof closurePlan> & { unreadable?: number[]; }; basis: ClosureBasis; declared: number[]; unreadable: number[]; leftover: { number: number; reason: string; } | undefined; };
type PlanInput = { issues: { number: number; state: string; labels?: string[]; reopenedAt?: string | null; }[]; prMergedAt: string | null; prBody: string; headRefName: string | null; repo: string; number: string; };

/** The merged PR's facts a `Closes: none` reading is made on: when it merged, its body and branch, its repository and its number. */
type ClosesNoneFacts = { prMergedAt: string | null; prBody: string | null | undefined; headRefName: string | null | undefined; repo: string; number: string; };

/** What a `Closes: none` that names the PR's own row leaves to close: the plan, its leftover row, and the rows it could not read. */
type ClosesNoneReading = { plan: Extract<ClosesNonePlan, { kind: "plan"; }>["plan"]; leftover: { number: number; reason: string; }; unreadable: number[]; };

export type ClosureEffects = { closeOne: typeof closeOneRow, strip: typeof stripClaimLabels, settle: (rowNumber: number) => import("./settle-closed-status.ts").SettleOutcome };

/** The effects `applyClosurePlan` performs, each of which reaches GitHub when live. */
const CLOSURE_EFFECTS = (["closeOne", "strip", "settle"] as const);

/**
 * #1360: THE LIVE SETTLE DEPENDENCIES, DEFINED ONCE. The per-merge path (`liveClosureEffects` below) and the sweep
 * (`close-rows-sweep.ts`'s `closeOnePr`) both settle with these. Measured before this existed: each built its own
 * inline, and dropping `currentStatus` from the sweep's copy left close-rows-sweep, trunk-sweep and close-rows-on-merge
 * at 49 / 0 -- a caller could lose the whole saving silently. `close-rows-on-merge.test.ts` holds both uses.
 */
export const LIVE_SETTLE_DEPS = Object.freeze({ moveStatus: moveProjectStatus, currentStatus: scopedStatus });

/**
 * Closes the rows a merged PR declared, because GitHub does not close them when a bot performs the merge. The reason GitHub skips them is a hypothesis this does not rely on: the close works whether or not it is true.
 * Each outcome is reported as its own: a run that resolved no references must not report success having done nothing, and a row already closed by hand is reported, not skipped.
 * The rate-limit readings bracket the whole dispatch, because a row's saving is a property of its total cost.
 */
function main() {
  refuseUnknownJobFlags();
  const { repo, number } = repoAndNumberOrExit();
  logRateLimit("before sweep (dispatch)");
  const { issues, sha, prMergedAt, headRefName, prBody } = readClosingReferences(repo, number);
  const prRef = repo === REPO ? number : `${repo}#${number}`;
  const planned = planOfPr({ issues, prMergedAt, prBody, headRefName, repo, number });
  if (planned.plan.none && planned.declared.length === 0) exitNothingDeclared({ number, prRef, sha, headRefName, prBody });
  announceBodyPlan(number, planned);
  closeAndExit({ planned, prRef, sha, prMergedAt });
}

function refuseUnknownJobFlags(): void {
  refuseUnknownFlags([], {
    entry: import.meta.url,
    command: "node packages/agent-org/src/close-rows-for-merged-pr.ts <pr-number>",
  });
}

function repoAndNumberOrExit(): { repo: string; number: string; } {
  const repo = process.env.GITHUB_REPOSITORY;
  const number = process.argv.slice(2).find((a) => /^\d+$/.test(a));
  if (!repo || !number) {
    console.error("CANNOT ASK: need GITHUB_REPOSITORY and a PR number.\n"
      + "  node packages/agent-org/src/close-rows-for-merged-pr.ts <pr-number>");
    process.exit(EXIT.CANNOT_ASK);
  }
  return { repo, number };
}

function planOfPr({ issues, prMergedAt, prBody, headRefName, repo, number }: PlanInput): PlannedPr {
  const planned = planForMergedPr({ issues, prMergedAt, prBody: repo === REPO ? prBody : "" }, (n) => liveLookupDeclaredRow(n, REPO));
  const own = planned.plan.none && planned.declared.length === 0 ? readClosesNonePlan({ prMergedAt, prBody, headRefName, repo, number }) : undefined;
  if (own === undefined) return { ...planned, leftover: undefined };
  return { plan: own.plan, basis: "closes-none", declared: [own.leftover.number], unreadable: own.unreadable, leftover: own.leftover };
}

function exitNothingDeclared({ number, prRef, sha, headRefName, prBody }: { number: string; prRef: string; sha: string; headRefName: string | null; prBody: string; }): void {
  console.log(`CLOSE-ROWS: #${number} declared NO closing references. Nothing to close.`);
  reportOrphanedRow({ branch: headRefName, prNumber: prRef, sha, declaration: declarationLine(prBody) }, liveOrphanEffects(REPO));
  exitAfterSweep(EXIT.DONE);
}

function closeAndExit({ planned, prRef, sha, prMergedAt }: { planned: PlannedPr; prRef: string; sha: string; prMergedAt: string | null; }): void {
  const { plan, basis, leftover } = planned;
  const result = applyClosurePlan(plan, { prNumber: prRef, sha, repo: REPO, basis }, liveClosureEffects());
  const { code, lines } = closeRowsExit(result, "CLOSE-ROWS");
  for (const line of lines) console.error(line);
  const closedHere = [...plan.close, ...plan.already].map((row) => row.number).filter((n) => !result.failed.includes(n));
  exitAfterSweep(verifyRowsExit({ closed: closedHere, prRef, mergedAt: prMergedAt, leftover, code }));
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
function verifyRowsExit(tail: { closed: number[]; prRef: string; mergedAt: string | null; leftover: { number: number; reason: string; } | undefined; code: number; }): number {
  const lost = tail.mergedAt === null ? [] : fileVerifyRowsFor(tail.closed, { prNumber: tail.prRef, mergedAt: tail.mergedAt, ...(tail.leftover ? { leftover: tail.leftover } : {}) },
    { read: (n) => liveReadBuildRow(n, REPO), effects: liveVerifyEffects(REPO), say: (line) => console.log(`CLOSE-ROWS: ${line}`) });
  if (lost.length > 0) console.error(`CLOSE-ROWS: no verify row for ${lost.length} closed build row(s): ${lost.map((n) => `#${n}`).join(" ")} -- the job is idempotent, so a re-run files it.`);
  return tail.code === EXIT.DONE && lost.length > 0 ? EXIT.COULD_NOT_CLOSE : tail.code;
}

/**
 * agent-org#750: GitHub resolved nothing and the body lists no `Closes #N`; a `Closes: none` that names the
 * PR's own row is the last reading. Prints and exits when the reason names a pull request (its number is not
 * a row), says the line for a row that is open and unclaimed (nobody holds it, so it is left), and returns
 * the plan the `Closes: none` names -- the row closes as built, and what the reason left is its leftover.
 * @param pr the merged PR's facts: when it merged, its body and branch, its repository and its number
 * @returns the plan to carry on with, or `undefined` when the run keeps the plan it has
 */
function readClosesNonePlan(pr: ClosesNoneFacts): ClosesNoneReading | undefined {
  const own = planClosesNone({ prMergedAt: pr.prMergedAt, prBody: pr.prBody, headRefName: pr.headRefName, prRepo: pr.repo, rowsRepo: REPO }, (n) => liveLookupDeclaredRow(n, REPO), (n) => liveIsPullRequest(n, REPO));
  if (own.kind === "pull-request") {
    console.log(pullRequestNotRowLine("CLOSE-ROWS", own.number));
    exitAfterSweep(EXIT.DONE);
  }
  if (own.kind === "unclaimed") {
    console.log(`CLOSE-ROWS: #${pr.number}'s \`Closes: none\` names #${own.number}, which is open and not claimed -- nobody holds it, so it is left (agent-org#750).`);
    return undefined;
  }
  return own.kind === "plan" ? { plan: own.plan, leftover: own.leftover, unreadable: own.unreadable } : undefined;
}

/**
 * Every exit after the "before sweep" reading pairs it with an "after sweep" reading, so the job log always carries a before and after pair.
 * @param code the exit code the run takes
 * @returns never, because the process exits
 */
function exitAfterSweep(code: number): never {
  logRateLimit("after sweep (dispatch)");
  process.exit(code);
}

/**
 * The merge facts of pull request `number` and the rows its closing references name, read in one GraphQL lookup. Exits CANNOT_ASK when the pull request is not merged into `main`,
 * or when the lookup fails.
 * The merged-into-`main` check is made here as well as in the workflow's `if:`, because a manual dispatch takes any pull request number, and a row whose work did not land must not close.
 * The one lookup carries each row's labels and last reopen, so stripping the claim needs no second round trip and reads the row at the instant of the close decision.
 * Only the issues GitHub itself resolved as closing references are returned, never a number named in prose.
 * @param repo the repository the pull request is in
 * @param number the pull request's number
 */
function readClosingReferences(repo: string, number: string) {
  try {
    return closingReferencesOf(repo, number, rows().mergedPullClosingOf({ repo, number, run: gh }));
  } catch (cause) {
    console.error(`CANNOT ASK: resolving #${number}'s closing references failed -- `
      + `${cause instanceof Error ? cause.message : cause}`);
    exitAfterSweep(EXIT.CANNOT_ASK);
  }
}

function closingReferencesOf(repo: string, number: string, pr: MergedPullClosing) {
  refuseUnlandedPr(number, pr);
  const issues = pr.closing.filter((i) => (i.repo ?? repo) === REPO).map(({ number: row, state, labels, reopenedAt }) => ({ number: row, state, labels, reopenedAt }));
  return {
    issues,
    sha: pr.mergeSha ?? "unknown",
    prMergedAt: pr.mergedAt,
    headRefName: pr.headRefName,
    prBody: pr.body,
  };
}

function refuseUnlandedPr(number: string, pr: MergedPullClosing): void {
  if (!pr.merged) {
    console.error(`CANNOT ASK: #${number} is not merged -- refusing to close rows for a PR whose work `
      + "may not have landed.");
    exitAfterSweep(EXIT.CANNOT_ASK);
  }
  if (pr.baseRefName !== "main") {
    console.error(`CANNOT ASK: #${number} merged into \`${pr.baseRefName}\`, not \`main\` -- refusing.`);
    exitAfterSweep(EXIT.CANNOT_ASK);
  }
}

/**
 * #2822: the FIFTH reported outcome, distinct from NONE DECLARED and from `declared and closed`: GitHub resolved
 * nothing and the plan is the body's own declaration. A declared row that could not be read is named here too.
 * Says nothing for a plan GitHub made.
 * @param number the pull request's number
 * @param given the closure's basis and its rows
 * @param given.basis whose word the closure is made on
 * @param given.declared the rows the body declares
 * @param given.unreadable the declared rows that could not be read
 */
function announceBodyPlan(number: string, { basis, declared, unreadable }: { basis: ClosureBasis; declared: number[]; unreadable: number[]; }) {
  if (basis === "closes-none") {
    announceClosesNone(number, declared, unreadable);
    return;
  }
  if (basis !== "body") return;
  console.log(`CLOSE-ROWS: #${number} GitHub resolved NO closing reference, but the body declares `
    + `#${declared.join(", #")} -- closing FROM THE BODY'S DECLARATION (#2822).`);
  for (const n of unreadable) console.log(`CLOSE-ROWS: #${n} COULD NOT BE READ -- declared, not closed.`);
}

function announceClosesNone(number: string, declared: number[], unreadable: number[]): void {
  console.log(`CLOSE-ROWS: #${number} GitHub resolved NO closing reference and the body lists none, but its \`Closes: none\` reason names #${declared.join(", #")}, `
    + "the row this branch was built for -- closing it as built and filing what is left (agent-org#750).");
  for (const n of unreadable) console.log(`CLOSE-ROWS: #${n} COULD NOT BE READ -- declared, not closed.`);
}

/**
 * #2822: READS ONE DECLARED ROW THE WAY THE MAIN LOOKUP READS A RESOLVED ONE -- state, labels and the last
 * `ReopenedEvent` -- so a row reopened after the merge is still `skip`, whatever produced the plan. `null` for
 * a number that is no issue here (a PR number, a typo) or a read that failed: "could not read" is never "closed".
 * @param rowNumber the declared row's number
 * @param repo the repository the row is in
 * @returns the row's number, state, labels and last reopen, or `null`
 */
export function liveLookupDeclaredRow(rowNumber: number, repo: string): { number: number; state: string; labels: string[]; reopenedAt: string | null; } | null {
  try {
    return rows().declaredRowOf({ repo, number: rowNumber, run: gh });
  } catch (cause) {
    console.log(`CLOSE-ROWS: could not read declared #${rowNumber} -- ${cause instanceof Error ? cause.message : cause}`);
    return null;
  }
}

/** A11-539: whether `number` of `repo` is a pull request. A refused read, and a number that is neither an issue nor a pull request, are both "not known to be one": the caller then reads it as unreadable, as before. */
export function liveIsPullRequest(number: number, repo: string): boolean {
  try {
    return rows().isPullRequestNumber({ repo, number, run: gh });
  } catch {
    return false;
  }
}

/** A11-539: the line both close paths print for a `Closes: none` reason whose `number` is a pull request, under their own `prefix`. */
export function pullRequestNotRowLine(prefix: "CLOSE-ROWS" | "SWEEP", number: number): string {
  return `${prefix}: #${number} is a pull request, not a row -- skipped`;
}

/**
 * Applies a resolved `closurePlan`: strips every already-closed row's claim labels (#776/#791 -- GitHub
 * can close a row NATIVELY, before this script ever runs, so `already` needs the identical strip `close`
 * gets), then closes each still-open row and strips its labels too. Split out of `main` so the WIRING --
 * which rows get closed, which get stripped, and that `already` is never silently skipped -- is
 * unit-testable without a live `gh` call, the same reason `close-rows-sweep.ts`'s own `closeOnePr` is
 * split out of ITS `main`. The effects are injected so a test can prove call order and arguments.
 *
 * #1400: THE THREE EFFECTS ARE REQUIRED, AND NONE HAS A LIVE DEFAULT. Each used to default to the real one, so a
 * test that injected two reached the third: two tests in `close-rows-on-merge.test.ts` called the LIVE Project 2
 * mover for #677 and #344 on every local run. Measured behind a `gh` shim: 2 board queries and 2 "could not move"
 * lines, with the file still 28 / 0, because `settleClosedStatus` never throws -- so pass/fail could not show it.
 * A missing effect is now refused by name before any effect runs, and `main()` passes `liveClosureEffects()`.
 *
 * #1877: `skip` is applied BEFORE the close loop and touches nothing -- no close, no strip, no Status
 * move. A row reopened after this exact PR merged already has a session's own reasoning on it; this
 * function's job is to leave that reasoning standing, not to weigh in under it.
 *
 * #2202: `owed` IS REPORTED, ROW BY ROW, BEFORE ANY STRIP -- the record of the question outlives the close because
 * `labelsToStrip` never takes `answer:*`, and this says so on the row (`owedNote`, for a row this run closes)
 * and in the job log (for every row, including one GitHub closed natively first).
 *
 * `already` rows are stripped too, because a row's claim is as stale when GitHub closed it natively a second before this script ran as when this script closed it.
 * The settle answer is read, not dropped: a bare settle call would let a run that moved no Status exit as done (#1299).
 * @param given the rows to close and to strip, the owed answers and the unreadable declared rows
 * @param given.close the open rows this merge closes
 * @param given.already the rows closed before this script ran
 * @param given.skip the rows reopened after this merge, left alone: a session's reasoning on them stands
 * @param given.owed the rows that leave the open population still owing an answer
 * @param given.unreadable the declared rows that could not be read, named and never closed
 * @param ctx the pull request's reference, merge sha, repository and basis
 * @param ctx.prNumber the pull request as its repository names it
 * @param ctx.sha the merge's commit sha
 * @param ctx.repo the repository the rows are in
 * @param ctx.basis whose word the closure is made on
 * @param effects the close, strip and settle effects, each required
 * @returns rows that could not be closed, the refusal for each closed row whose Status did not move, the rows left alone, and the owed answers
 */
export function applyClosurePlan({ close, already, skip = [], owed = [], unreadable = [] }: ClosurePlanRows, ctx: ClosureContext, effects: ClosureEffects): ClosureResult {
  assertEffectsGiven(effects);
  const step: ClosureStep = { owed, ctx, effects, unsettled: [] };
  for (const row of already) finishAlready(row, step);
  const skipped = skippedRows(skip, ctx.prNumber);
  const failed = closeOpenRows({ close, unreadable, step });
  return { failed, unsettled: step.unsettled, skipped, owed: owed.filter((o) => !failed.includes(o.number)) };
}

function assertEffectsGiven(effects: ClosureEffects): void {
  const missing = CLOSURE_EFFECTS.filter((name) => typeof effects?.[name] !== "function");
  if (missing.length > 0) {
    throw new Error(`applyClosurePlan: no ${missing.join(", ")} given -- every effect is required, because a `
      + "defaulted one is a live GitHub call (#1400: tests reached the real Project 2 mover through the one they omitted).");
  }
}

function finishAlready({ number: rowNumber, labels }: { number: number; labels: string[]; }, step: ClosureStep): void {
  console.log(`CLOSE-ROWS: #${rowNumber} ALREADY CLOSED -- left alone.`);
  finishRow(rowNumber, labels, step);
}

function skippedRows(skip: { number: number; labels: string[]; }[], prNumber: string): number[] {
  return skip.map(({ number: rowNumber }) => {
    console.log(`CLOSE-ROWS: #${rowNumber} SKIPPED -- reopened after PR ${prName(prNumber)} merged; left alone (#1877).`);
    return rowNumber;
  });
}

function closeOpenRows({ close, unreadable, step }: { close: { number: number; labels: string[]; }[]; unreadable: number[]; step: ClosureStep; }): number[] {
  const failed: number[] = [...unreadable];
  for (const { number: rowNumber, labels } of close) {
    if (!closeAndFinish(rowNumber, labels, step)) failed.push(rowNumber);
  }
  return failed;
}

function closeAndFinish(rowNumber: number, labels: string[], step: ClosureStep): boolean {
  const owedBy = step.owed.filter((o) => o.number === rowNumber).map((o) => o.session);
  const closed = step.effects.closeOne(rowNumber, { ...step.ctx, owedBy });
  if (!closed) return false;
  finishRow(rowNumber, labels, step);
  return true;
}

function finishRow(rowNumber: number, labels: string[], step: ClosureStep): void {
  reportOwed(rowNumber, step.owed);
  step.effects.strip(rowNumber, labels, { repo: step.ctx.repo });
  step.unsettled.push(...step.effects.settle(rowNumber).refused);
}

function reportOwed(rowNumber: number, owed: { number: number; session: string; }[]): void {
  for (const { session } of owed.filter((o) => o.number === rowNumber)) {
    console.log(`CLOSE-ROWS: #${rowNumber} IS CLOSED STILL OWING AN ANSWER from ${session} -- \`${ANSWER_PREFIX}${session}\` `
      + "KEPT, and the gate keeps waking that session (#2202).");
  }
}

/**
 * THE LIVE EFFECTS, NAMED IN ONE PLACE (#1400). `main()` passes these; a test passes its own. `closeOneRow` is
 * `gh issue close`, `stripClaimLabels` is `gh issue edit`, and `settle` moves a Project 2 Status.
 * @returns
 */
export function liveClosureEffects(): ClosureEffects {
  return {
    closeOne: closeOneRow, strip: stripClaimLabels,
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
function closeOneRow(rowNumber: number, { prNumber, sha, repo, owedBy = [], basis = "github" }: { prNumber: string; sha: string; repo: string; owedBy?: string[]; basis?: ClosureBasis; }): boolean {
  const sentence = closingComment(rowNumber, { prNumber, sha, owedBy, basis });
  try {
    return closeAndSay({ rowNumber, prNumber, sha, repo, sentence, basis });
  } catch (cause) {
    console.log(`CLOSE-ROWS: #${rowNumber} COULD NOT CLOSE -- ${cause instanceof Error ? cause.message : cause}`);
    return false;
  }
}

function closeAndSay({ rowNumber, prNumber, sha, repo, sentence, basis }: { rowNumber: number; prNumber: string; sha: string; repo: string; sentence: string; basis: ClosureBasis; }): boolean {
  rows().closeCompletedRow({ repo, row: rowNumber, comment: sentence, run: gh });
  console.log(`CLOSE-ROWS: #${rowNumber} CLOSED${basis === "body" ? " FROM THE BODY'S DECLARATION" : basis === "closes-none" ? " FROM A `Closes: none` THAT NAMES IT" : ""} (PR ${prName(prNumber)}, merge ${sha}).`);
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
export function stripClaimLabels(rowNumber: number, labels: string[], options: { repo: string; logPrefix?: string; }) {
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
 * @param repo the repository the rows are in
 * @returns the effects the verify row performs
 */
export function liveVerifyEffects(repo: string): VerifyEffects {
  return {
    findExisting: (build) => existingVerifyRow(repo, build),
    create: (plan) => rows().fileRowInMilestone({ repo, title: plan.title, body: plan.body, labels: plan.labels, milestone: plan.milestone, run: gh }),
    blockBy: (child, build) => addBlockedByEdge(repo, child, build),
    addSubIssue: (child, parent) => addSubIssueOf(repo, child, parent),
    board: (child) => boardOrSay(child),
  };
}

function existingVerifyRow(repo: string, build: BuildRow): number | null {
  const found = readRowsSince({ run: gh, ask: { kind: "issues", states: ["OPEN", "CLOSED"], orderBy: "CREATED_AT", repo, select: "number body", newest: VERIFY_ROW_WINDOW } });
  return found.find((row) => String(row.body ?? "").includes(verifyMarker(build.number)))?.number ?? null;
}

function addBlockedByEdge(repo: string, child: number, build: number): void {
  rows().addBlockedByEdge({ repo, row: child, blocker: build, run: gh });
}

function addSubIssueOf(repo: string, child: number, parent: number): void {
  rows().addSubIssueTo({ repo, parent, child, run: gh });
}

function boardOrSay(child: number): string | null {
  try {
    execFileSync(process.execPath, [fileURLToPath(new URL("./row-file.ts", import.meta.url)), `--board=${child}`], { encoding: "utf8", stdio: "pipe" });
    return null;
  } catch (cause) {
    const said = (cause as { stderr?: string; stdout?: string; message: string; });
    return (said.stderr || said.stdout || said.message).trim().split("\n")[0];
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
