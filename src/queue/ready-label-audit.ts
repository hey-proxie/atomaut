#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: audit the tracker's ready label for contradictions, debris, and rows absent from the board `ready` MUST BE MUTUALLY EXCLUSIVE WITH EVERY LABEL THAT ALREADY MEANS "NOT ACTUALLY PICKABLE".
/**
 * Imports stay relative, not package specifiers: this file is reachable from a pre-install entry, where a package's `dist/` is not built and the import dies with ERR_MODULE_NOT_FOUND.
 * Every GitHub read goes through the code host's operations, never a direct `gh` call.
 * Labels and vocabulary come from the module that owns them and are never restated here, because two copies of one fact drifted.
 * `labelsToStrip` is imported for its pure decision only, and `close-rows-for-merged-pr.ts` must never import this file back, or the two form a cycle.
 * `READY_LABEL` and `WAS_READY_LABEL` are re-exported from their owner, because this file never uses them locally.
 * This file reports label debris and never strips it: the tracker's labels are `product-manager`'s to change, by hand.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import {   CLAIM_LABEL } from "../claims/claim-labels.ts";
export {WAS_READY_LABEL} from "../claims/claim-labels.ts";
export {READY_LABEL} from "../claims/claim-labels.ts";
import { inScope, fetchOpenIssuesChecked,   } from "../ready-label-audit/tracker-walk.ts";
export {fetchOpenIssuesChecked} from "../ready-label-audit/tracker-walk.ts";
export {fetchReportedOpenIssueNumbers} from "../ready-label-audit/tracker-walk.ts";
export {fetchReadyRowsWithBodies} from "../ready-label-audit/tracker-walk.ts";
import type { AuditScope } from "../ready-label-audit/tracker-walk.ts";
import { claimsNobodyIsWorking, fetchClaimActivity, formatDeadClaimLine } from "../ready-label-audit/dead-claims.ts";
import type { StaleClaim } from "../ready-label-audit/dead-claims.ts";
import {  reportMutexViolations, reportHandClaims, reportBothBoardLabels, reportStrandedByIncompleteDecline, reportStateLabels } from "../ready-label-audit/label-contradictions.ts";
export {reportStateLabels} from "../ready-label-audit/label-contradictions.ts";
export {MUTEX_LABELS} from "../ready-label-audit/label-contradictions.ts";
import { reportStatusLabelDisagreements, reportUnclaimableReadyRows, reportAbsentFromBoard,  } from "../ready-label-audit/board-and-template-checks.ts";
export {openRowsAbsentFromBoard} from "../ready-label-audit/board-and-template-checks.ts";
import { reportInvisibleRows, reportLabelless, reportClosedDebris } from "../ready-label-audit/reachability-and-debris.ts";
export {labellessRows} from "../ready-label-audit/reachability-and-debris.ts";
export {invisibleRows} from "../ready-label-audit/reachability-and-debris.ts";
import { reportAlreadyMerged, reportSoleUnmergedCloser } from "../ready-label-audit/merged-closer-checks.ts";
import { reportUnattributableClosedRows } from "../ready-label-audit/provenance-checks.ts";
import { reportCoverageTrackerDisagreement, reportReleaseDrift, reportGuidanceDrift } from "../ready-label-audit/coverage-and-filing-checks.ts";
export {readRowFilingDoc} from "../ready-label-audit/coverage-and-filing-checks.ts";
import { reportProseBlockers, reportNewUmbrellaEdges } from "../ready-label-audit/waits-and-umbrella-edges.ts";
export {newUmbrellaEdges} from "../ready-label-audit/waits-and-umbrella-edges.ts";
export {UMBRELLA_EDGE_REFUSED_FROM} from "../ready-label-audit/waits-and-umbrella-edges.ts";


/**
 * Runs `git`, and only git (`branchAges`); the GitHub reads go through the code host, with `ghRun`.
 * @param command the program to run
 * @param commandArguments its arguments
 */
const defaultRun: (command: string, commandArguments: string[]) => string = (command, commandArguments): string => execFileSync(command, commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() });

/** Reports the claims nobody is working. Returns the count, so the caller decides severity. */
function reportDeadClaims() {
  const { issues, reportedCount } = fetchOpenIssuesChecked();
  const claimed = issues.filter((i) => i.labels.includes(CLAIM_LABEL));
  const stale = claimsNobodyIsWorking(claimed, fetchClaimActivity(claimed.map((i) => i.number), { branchAgesOf: (numbers) => branchAges(numbers, defaultRun) }));
  if (stale.length === 0) {
    reportNoDeadClaims(issues.length, reportedCount);
    return 0;
  }
  reportStaleClaims(stale);
  return stale.length;
}

/**
 * The `OK` line for a read that found no claim nobody is working.
 * @param checked the open issues examined
 * @param reportedCount the open issues GitHub's search index reports
 */
function reportNoDeadClaims(checked: number, reportedCount: number): void {
  process.stdout.write(`OK  ${checked} of ${reportedCount} open issue(s) checked; every `
    + `\`${CLAIM_LABEL}\` row has an open PR, a push, or a comment in the last four hours -- the same `
    + "three legs as `ceo`'s release rule (#723)\n");
}

/**
 * One `DEAD-CLAIM` line per stale claim, then the count on stderr.
 * @param stale the claims nobody is working
 */
function reportStaleClaims(stale: StaleClaim[]): void {
  for (const claim of stale) {
    process.stdout.write(formatDeadClaimLine(claim));
  }
  process.stderr.write(`\n${stale.length} \`in-progress\` row(s) nobody is working. A claim with no `
    + "holder is invisible to everyone reading the board.\n");
}

/**
 * The age of the newest branch whose name ends in each row number. A row with no branch stays absent rather than becoming a large age, since the caller must tell "not pushed yet" from "never existed".
 * @param numbers the row numbers to look for
 * @param run runs `git`
 */
function branchAges(numbers: number[], run: typeof defaultRun): Map<number, number> {
  const ages: Map<number, number> = new Map();
  const refs = run("git", ["for-each-ref", "--format=%(refname:short) %(committerdate:unix)",
    "refs/remotes/origin"]);
  const now = Math.floor(Date.now() / 1000);
  for (const line of refs.split("\n")) {
    recordBranchAge(ages, { line, now, numbers });
  }
  return ages;
}

/**
 * Records one `for-each-ref` line's age against the row its branch name ends in, keeping the newest.
 * @param ages the ages recorded so far, updated in place
 * @param given the line to read
 * @param given.line one line of `for-each-ref`: the branch name and its commit time
 * @param given.now the current time, in unix seconds
 * @param given.numbers the row numbers to look for
 */
function recordBranchAge(ages: Map<number, number>, { line, now, numbers }: { line: string; now: number; numbers: number[]; }): void {
  const [name, when] = line.trim().split(/\s+/, 2);
  if (!name || !when) return;
  const match = /-(\d+)$/.exec(name);
  if (!match || !numbers.includes(Number(match[1]))) return;
  const rowNumber = Number(match[1]);
  const minutes = Math.floor((now - Number(when)) / 60);
  const previous = ages.get(rowNumber);
  if (previous === undefined || minutes < previous) ages.set(rowNumber, minutes);
}

/**
 * The checks, in the order they run. A list rather than hand-written try blocks, so that a check which cannot ask its question does not silence the checks after it.
 * The annotation keeps the element type fixed, so the destructure at the call site still narrows.
 * `state labels` exists because a row can carry other labels and still have no state; `half-promoted rows` is the opposite defect to `rows no cause can reach`.
 * `unclaimable ready rows` catches a ready row whose template a claim would refuse, and `status vs ready label` is the only check that compares a label with the board Status.
 */
export const CHECKS: [string, () => number][] = [
  ["open issues", reportMutexViolations],
  ["hand claims", reportHandClaims],
  ["labelless rows", reportLabelless],
  ["state labels", reportStateLabels],
  ["declined rows", reportStrandedByIncompleteDecline],
  ["closed issues", reportClosedDebris],
  ["board membership", reportAbsentFromBoard],
  ["closing PR references", reportAlreadyMerged],
  ["claim activity", reportDeadClaims],
  ["closed-row provenance", reportUnattributableClosedRows],
  ["closing PR never merged", reportSoleUnmergedCloser],
  ["coverage vs tracker", reportCoverageTrackerDisagreement],
  ["release declaration", reportReleaseDrift],
  ["filing guidance", reportGuidanceDrift],
  ["waits stated in prose", reportProseBlockers],
  ["edges onto umbrella rows", reportNewUmbrellaEdges],
  ["rows no cause can reach", reportInvisibleRows],
  ["half-promoted rows", reportBothBoardLabels],
  ["unclaimable ready rows", reportUnclaimableReadyRows],
  ["status vs ready label", reportStatusLabelDisagreements],
];

/**
 * The checks that read a source this file does not choose, each with its reason, so that skipping one for a keyed tracker is a said skip and never a quiet none.
 * A keyed tracker gets them when those readers take a repository; until then they are not run for it, and they are not counted as clean for it.
 */
const PRIMARY_ONLY: ReadonlyMap<string, string> = new Map([
  ["board membership", "board-snapshot.ts reads the primary project's board only"],
  ["status vs ready label", "board-snapshot.ts reads the primary project's board only"],
  ["closed-row provenance", "claim-provenance.ts reads the primary repository's event log only"],
  ["coverage vs tracker", "criterion-coverage.ts is the product's criterion table"],
  ["release declaration", "the release milestone is the product's"],
  ["filing guidance", "the release milestone is the product's"],
]);

/**
 * Runs every check and sets the exit code. Only an unexplained refusal exits 2; a findings count exits 1.
 * The named credential gap is stated as partial and never fails the job, since no agent here can grant it.
 */
function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "ready-label-audit" });
  const { findings, refused, notRun, skipped, total } = auditTrackers(trackersOf());
  reportPartialAudit({ refused, notRun, total });
  reportSkippedChecks(skipped);
  if (refused.length > 0) {
    process.exitCode = 2;
    return;
  }
  if (findings > 0) process.exitCode = 1;
}

/**
 * The stderr line that says how many checks did not answer, and why, when any did not.
 * @param given the outcome of the run
 * @param given.refused the checks that refused for an unexplained reason
 * @param given.notRun the checks that could not run for the named credential gap
 * @param given.total how many checks were asked
 */
function reportPartialAudit({ refused, notRun, total }: { refused: string[]; notRun: string[]; total: number; }): void {
  const partial = refused.length + notRun.length;
  if (partial > 0) {
    process.stderr.write(`\n${partial} of ${total} check(s) did not answer -- ${partialClauses({ refused, notRun }).join("; ")}. `
      + `The count above is a PARTIAL audit and must not be read as a clean one -- an unasked question `
      + "and a question answered `none` are different states.\n");
  }
}

/**
 * The clauses that name the checks which did not answer, one per kind of gap.
 * @param given the checks that did not answer
 * @param given.refused the checks that refused for an unexplained reason
 * @param given.notRun the checks that could not run for the named credential gap
 */
function partialClauses({ refused, notRun }: { refused: string[]; notRun: string[]; }): string[] {
  const clauses: string[] = [];
  if (notRun.length > 0) {
    clauses.push(`${notRun.length} could not run for #546's one named, ungrantable credential gap: `
      + `${notRun.join(", ")}`);
  }
  if (refused.length > 0) {
    clauses.push(`${refused.length} refused for an unexplained reason: ${refused.join(", ")}`);
  }
  return clauses;
}

/**
 * The stderr line that names the checks skipped for a keyed tracker, when there are any.
 * @param skipped the checks that were not run
 */
function reportSkippedChecks(skipped: string[]): void {
  if (skipped.length > 0) {
    process.stderr.write(`\n${skipped.length} check(s) were NOT RUN for a keyed tracker, because the reader each one uses is aimed at the primary project: ${skipped.join(", ")}. `
      + "They are not counted as clean for it.\n");
  }
}

/**
 * Runs the checks once per declared tracker. With one tracker nothing is added to the output. With several, each tracker's checks follow a heading and every check is named with its tracker, so a read that fails on one is reported for that tracker and the others' findings still count.
 * A check in `PRIMARY_ONLY` is said to be not run for a keyed tracker and listed in `skipped`.
 * @param scopes the trackers to audit
 * @param options the checks to run
 * @param options.checks the checks to run, `CHECKS` by default
 */
export function auditTrackers(scopes: AuditScope[], { checks = CHECKS }: { checks?: [string, () => number][]; } = {}): { findings: number; refused: string[]; notRun: string[]; skipped: string[]; total: number; } {
  const isSeveral = scopes.length > 1;
  const result: AuditResult = { findings: 0, refused: [], notRun: [], skipped: [], total: checks.length * scopes.length };
  for (const [position, scope] of scopes.entries()) {
    result.findings += auditTracker({ position, scope, several: isSeveral, checks, result });
  }
  return result;
}

type AuditResult = { findings: number; refused: string[]; notRun: string[]; skipped: string[]; total: number; };

/**
 * Runs every check of one tracker, under its heading when the run has several trackers.
 * @param given the tracker and the run it belongs to
 * @param given.position the tracker's place in the run
 * @param given.scope the tracker
 * @param given.several whether the run has more than one tracker
 * @param given.checks the checks to run
 * @param given.result the run's outcome, updated in place
 */
function auditTracker({ position, scope, several, checks, result }: { position: number; scope: AuditScope; several: boolean; checks: [string, () => number][]; result: AuditResult; }): number {
  const suffix = several || scope.key !== "" ? ` (${scope.key === "" ? scope.repo : scope.key})` : "";
  if (several) process.stdout.write(`${position > 0 ? "\n" : ""}== tracker ${scope.key === "" ? "(primary)" : scope.key} -- ${scope.repo} ==\n`);
  let findings = 0;
  checks.forEach(([what, check], index) => {
    findings += auditCheck({ what, check, index, scope, suffix, result });
  });
  return findings;
}

/**
 * Runs one check of one tracker, or says it is not run for a keyed tracker.
 * @param given the check and where it runs
 * @param given.what the check's label
 * @param given.check the check to run
 * @param given.index the check's place in the list
 * @param given.scope the tracker
 * @param given.suffix the tracker's name, appended to the label
 * @param given.result the run's outcome, whose lists are updated in place
 * @returns the findings this check reported
 */
function auditCheck({ what, check, index, scope, suffix, result }: { what: string; check: () => number; index: number; scope: AuditScope; suffix: string; result: AuditResult; }): number {
  if (index > 0) process.stdout.write("\n");
  const reason = scope.key === "" ? undefined : PRIMARY_ONLY.get(what);
  if (reason !== undefined) {
    skipCheck({ label: `${what}${suffix}`, reason, result });
    return 0;
  }
  return inScope(scope, () => runCheck({ what: `${what}${suffix}`, check, refused: result.refused, notRun: result.notRun }));
}

/**
 * Says that a check is not run for a keyed tracker, and records the skip.
 * @param given the skipped check
 * @param given.label the check's label with its tracker
 * @param given.reason why the check is not run
 * @param given.result the run's outcome, updated in place
 */
function skipCheck({ label, reason, result }: { label: string; reason: string; result: AuditResult; }): void {
  process.stdout.write(`NOT RUN  ${label}: ${reason}\n`);
  result.skipped.push(label);
}

/**
 * Runs one check. A check that throws could not ask its question, so it is a refusal and never a clean zero.
 * The one named credential gap (#546) goes to `notRun` instead, because a job red on a capability nobody can grant teaches everyone to ignore it. Every other throw stays a refusal.
 * @param given the check to run and the lists its failure joins
 * @param given.what the check's label, printed with its outcome
 * @param given.check the check to run
 * @param given.refused the list that unexplained failures join
 * @param given.notRun the list that the named credential gap joins
 */
function runCheck({ what, check, refused, notRun = [] }: { what: string; check: () => number; refused: string[]; notRun?: string[]; }): number {
  try {
    return check();
  } catch (error) {
    recordFailure({ what, message: (error as Error).message, refused, notRun });
    return 0;
  }
}

/**
 * Prints a failed check's error and files the check under `notRun` or `refused`.
 * @param given the failed check
 * @param given.what the check's label
 * @param given.message the error's message
 * @param given.refused the list that unexplained failures join
 * @param given.notRun the list that the named credential gap joins
 */
function recordFailure({ what, message, refused, notRun }: { what: string; message: string; refused: string[]; notRun: string[]; }): void {
  if (isProjectsCredentialGap(message)) {
    noteCredentialGap({ what, message, notRun });
  } else {
    noteRefusal({ what, message, refused });
  }
}

/**
 * Prints the named credential gap, and files the check under `notRun`.
 * @param given the failed check
 * @param given.what the check's label
 * @param given.message the error's message
 * @param given.notRun the list that the named credential gap joins
 */
function noteCredentialGap({ what, message, notRun }: { what: string; message: string; notRun: string[]; }): void {
  process.stderr.write(`NOT RUN ${what}: ${message} -- a named credential is absent (#546); only a `
    + "human can widen it, so this is counted apart from a genuine refusal.\n");
  notRun.push(what);
}

/**
 * Prints an unexplained failure, and files the check under `refused`.
 * @param given the failed check
 * @param given.what the check's label
 * @param given.message the error's message
 * @param given.refused the list that unexplained failures join
 */
function noteRefusal({ what, message, refused }: { what: string; message: string; refused: string[]; }): void {
  process.stderr.write(`COULD NOT AUDIT ${what}: ${message}\n`);
  refused.push(what);
}

/**
 * Whether a check's error is the one named credential gap: GitHub answers a missing project and a project this token cannot see with the same "could not resolve" wording, and the project exists, so a failure naming `ProjectV2` is that gap.
 * The match is case-insensitive, because GitHub spells the type name `ProjectV2` in one failure and the field path `user.projectV2` in another. It is not widened further, since a broader match would turn a real, unexplained refusal into a silent skip.
 * It is tested against a captured real message, never a written one.
 * @param message the error message to classify
 */
function isProjectsCredentialGap(message: string): boolean {
  return /projectv2/i.test(message);
}

/**
 * The trackers this run audits: every declared tracker, each with the code repository of the same key. A tracker with no code repository of its own is read for pull requests in its own repository, where its rows' closing references resolve.
 * @param declaration the declared trackers and code repositories, injected by a test
 * @param declaration.tracker the trackers, each with `key` and `repo`
 * @param declaration.code the code repositories, each with `key` and `repo`
 */
export function trackersOf(declaration: { tracker: readonly { key: string; repo: string; }[]; code: readonly { key: string; repo: string; }[]; } = homeProjectDeclaration()): AuditScope[] {
  return declaration.tracker.map(({ key, repo }) => ({ key, repo, codeRepo: declaration.code.find((code) => code.key === key)?.repo ?? repo }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
