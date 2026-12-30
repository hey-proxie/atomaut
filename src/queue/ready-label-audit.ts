// @ts-check
/**
 * Imports stay relative, not package specifiers: this file is reachable from a pre-install entry, where a package's `dist/` is not built and the import dies with ERR_MODULE_NOT_FOUND.
 * Every GitHub read goes through the code host's operations, never a direct `gh` call.
 * Labels and vocabulary come from the module that owns them and are never restated here, because two copies of one fact drifted.
 * `labelsToStrip` is imported for its pure decision only, and `close-rows-for-merged-pr.ts` must never import this file back, or the two form a cycle.
 * `READY_LABEL` and `DECLINED_FROM_READY_LABEL` are re-exported from their owner, because this file never uses them locally.
 * This file reports label debris and never strips it: the tracker's labels are `product-manager`'s to change, by hand.
 */
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import { reportAbsentFromBoard, reportStatusLabelDisagreements, reportUnclaimableReadyRows } from "../ready-label-audit/board-and-template-checks.ts";
import { runCheck } from "../ready-label-audit/check-run.ts";
import { reportCoverageTrackerDisagreement } from "../ready-label-audit/coverage-and-filing-checks.ts";
import { reportGuidanceDrift } from "../ready-label-audit/coverage-and-filing-checks/guidance-drift.ts";
import { reportReleaseDrift } from "../ready-label-audit/coverage-and-filing-checks/release-drift.ts";
import { reportDeadClaims } from "../ready-label-audit/dead-claim-check.ts";
import { reportBothBoardLabels, reportHandClaims, reportMutexViolations, reportStateLabels, reportStrandedByIncompleteDecline } from "../ready-label-audit/label-contradictions.ts";
import { reportAlreadyMerged } from "../ready-label-audit/merged-closer-checks.ts";
import { reportSoleUnmergedCloser } from "../ready-label-audit/merged-closer-checks/sole-unmerged-closer.ts";
import { reportClosedDebris, reportInvisibleRows, reportLabelless } from "../ready-label-audit/reachability-and-debris.ts";
import { inScope } from "../ready-label-audit/tracker-walk/audit-scope.ts";
import type { AuditScope } from "../ready-label-audit/tracker-walk/audit-scope.types.ts";
import { reportPartialAudit, reportSkippedChecks } from "../ready-label-audit/unasked-checks-lines.ts";
import { reportUnattributableClosedRows } from "../ready-label-audit/unattributable-closed-rows.ts";
import { reportNewUmbrellaEdges, reportProseBlockers } from "../ready-label-audit/waits-and-umbrella-edges.ts";
import type { AuditCheck, AuditCheckInput, AuditOptions, AuditResult, AuditTrackerInput, SkippedCheckInput, TrackerDeclaration } from "./ready-label-audit.types.ts";
export {DECLINED_FROM_READY_LABEL} from "../claims/claim-labels.ts";
export {READY_LABEL} from "../claims/claim-labels.ts";
export {openRowsAbsentFromBoard} from "../ready-label-audit/board-and-template-checks.ts";
export {readRowFilingDocument} from "../ready-label-audit/coverage-and-filing-checks/guidance-drift.ts";
export {reportStateLabels} from "../ready-label-audit/label-contradictions.ts";
export {MUTEX_LABELS} from "../ready-label-audit/label-contradictions.ts";
export {labellessRows} from "../ready-label-audit/reachability-and-debris.ts";
export {invisibleRows} from "../ready-label-audit/reachability-and-debris.ts";
export {fetchOpenIssuesChecked} from "../ready-label-audit/tracker-walk.ts";
export {fetchReportedOpenIssueNumbers} from "../ready-label-audit/tracker-walk.ts";
export {fetchReadyRowsWithBodies} from "../ready-label-audit/tracker-walk/labelled-row-reads.ts";
export {newUmbrellaEdges} from "../ready-label-audit/waits-and-umbrella-edges.ts";
export {UMBRELLA_EDGE_REFUSED_FROM} from "../ready-label-audit/waits-and-umbrella-edges.ts";

/**
 * The checks, in the order they run. A list rather than hand-written try blocks, so that a check which cannot ask its question does not silence the checks after it.
 * The annotation keeps the element type fixed, so the destructure at the call site still narrows.
 * `state labels` exists because a row can carry other labels and still have no state; `half-promoted rows` is the opposite defect to `rows no cause can reach`.
 * `unclaimable ready rows` catches a ready row whose template a claim would refuse, and `status vs ready label` is the only check that compares a label with the board Status.
 */
export const CHECKS: AuditCheck[] = [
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
export function main() {
  refuseUnknownFlags([], { entry: new URL("../commands/queue/ready-label-audit-cli.ts", import.meta.url).href, command: "ready-label-audit" });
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
 * Runs the checks once per declared tracker. With one tracker nothing is added to the output. With several, each tracker's checks follow a heading and every check is named with its tracker, so a read that fails on one is reported for that tracker and the others' findings still count.
 * A check in `PRIMARY_ONLY` is said to be not run for a keyed tracker and listed in `skipped`.
 * @param scopes the trackers to audit
 * @param options the checks to run
 * @param options.checks the checks to run, `CHECKS` by default
 */
export function auditTrackers(scopes: AuditScope[], { checks = CHECKS }: AuditOptions = {}): AuditResult {
  const isSeveral = scopes.length > 1;
  const result: AuditResult = { findings: 0, refused: [], notRun: [], skipped: [], total: checks.length * scopes.length };
  for (const [position, scope] of scopes.entries()) {
    result.findings += auditTracker({ position, scope, several: isSeveral, checks, result });
  }
  return result;
}

/**
 * Runs every check of one tracker, under its heading when the run has several trackers.
 * @param given the tracker and the run it belongs to
 * @param given.position the tracker's place in the run
 * @param given.scope the tracker
 * @param given.several whether the run has more than one tracker
 * @param given.checks the checks to run
 * @param given.result the run's outcome, updated in place
 */
function auditTracker({ position, scope, several, checks, result }: AuditTrackerInput): number {
  const suffix = several || scope.key !== "" ? ` (${scope.key === "" ? scope.repo : scope.key})` : "";
  if (several) process.stdout.write(`${position > 0 ? "\n" : ""}== tracker ${scope.key === "" ? "(primary)" : scope.key} -- ${scope.repo} ==\n`);
  let findings = 0;
  for (const [index, [what, check]] of checks.entries()) {
    findings += auditCheck({ what, check, index, scope, suffix, result });
  }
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
function auditCheck({ what, check, index, scope, suffix, result }: AuditCheckInput): number {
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
function skipCheck({ label, reason, result }: SkippedCheckInput): void {
  process.stdout.write(`NOT RUN  ${label}: ${reason}\n`);
  result.skipped.push(label);
}

/**
 * The trackers this run audits: every declared tracker, each with the code repository of the same key. A tracker with no code repository of its own is read for pull requests in its own repository, where its rows' closing references resolve.
 * @param declaration the declared trackers and code repositories, injected by a test
 * @param declaration.tracker the trackers, each with `key` and `repo`
 * @param declaration.code the code repositories, each with `key` and `repo`
 */
export function trackersOf(declaration: TrackerDeclaration = homeProjectDeclaration()): AuditScope[] {
  return declaration.tracker.map(({ key, repo }) => ({ key, repo, codeRepo: declaration.code.find((code) => code.key === key)?.repo ?? repo }));
}
