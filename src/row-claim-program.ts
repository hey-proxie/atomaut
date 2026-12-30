// @ts-check
/**
 * Runs the command. The claim's writes, and its decline and report steps, live in `row-claim/`.
 * Imports are relative, never a package specifier: this file is reachable from a pre-install entry where a dist build may be missing.
 * `CLAIM_LABEL` and `STARTED_LABEL` are re-exported from their module.
 * The claim scope and the claim-record leaves live in their own files, because the tick cannot import this file.
 * The entry guard compares `fileURLToPath` values, not `.pathname`, since a pathname is percent-encoded and a path with a space would never match.
 */

import { launchGate } from "./board-snapshot/on-disk/launch-check.ts";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { rows } from "./plugins/rows.ts";
import { recordClaimRefusal } from "./row-claim/claim-refusal-and-check-logs.ts";
import type { ClaimOutcome } from "./row-claim/claim-runners-and-vocabulary.types.ts";
import { claimRow, dispatchRow } from "./row-claim/claim-writes/label-claim.ts";
import { claimWithWorktree } from "./row-claim/claim-writes/worktree-claim.ts";
import { ROW_CLAIM_FLAGS, trackerKeyOf } from "./row-claim/command/claim-cli-arguments.ts";
import { runDeclineOrConflict, runDispatchOrClaim } from "./row-claim/command/claim-cli-commands.ts";
import type { ClaimAsk, ClaimOptions } from "./row-claim/command/claim-cli-commands.types.ts";
import { usage } from "./row-claim/command/claim-cli-usage.ts";
import { runStatus } from "./row-claim/command/claim-status-report.ts";
import { drainedNow, instanceNow, isPersistentNow } from "./row-claim/held-row/claim-instance-state.ts";
import { staleRuleReason } from "./row-claim/stale-rule-guard.ts";
import { REPOSITORY as INSTALLED_RULE_REPOSITORY } from "./row-claim/stale-rule-guard/installed-copy.ts";

export { CLAIM_LABEL, STARTED_LABEL } from "./claims/claim-labels.ts";
export { scopeHash } from "./claims/claim-scope.ts";
export { claimRecordFrom, claimStatus, fetchClaimComments } from "./row-claim/claim-record-reading.ts";
export { CLAIM_REFUSAL_TEXTS, latestCheckFor, recordCheck, recordClaimRefusal, recordConflict } from "./row-claim/claim-refusal-and-check-logs.ts";
export { CLAIM_CALL_MS, claimGh, WORKTREE_CAP } from "./row-claim/claim-runners-and-vocabulary.ts";
export type { Tracker } from "./row-claim/claim-runners-and-vocabulary.types.ts";
export { decideClaim, labelSetForClaim, persistentReason } from "./row-claim/claim-writes/claim-decision-and-label-writes.ts";
export { testsFirstClaimReason } from "./row-claim/claim-writes/claim-decision-and-label-writes/pre-write-checks.ts";
export { moveProjectStatus, NO_BOARD_DECLARED } from "./row-claim/claim-writes/claim-project-status.ts";
export { declineRow, recordPredecessorGone } from "./row-claim/claim-writes/claim-release-and-decline.ts";
export { ensureLabelsExist } from "./row-claim/claim-writes/claim-release-and-decline/label-creation.ts";
export { claimRecordComment } from "./row-claim/claim-writes/claim-release-and-decline/release-record.ts";
export { fetchLabels } from "./row-claim/claim-writes/claim-release-and-decline/row-read.ts";
export { claimLineFor, ROW_CLAIM_FLAGS } from "./row-claim/command/claim-cli-arguments.ts";
export { b4Lines, reportB4 } from "./row-claim/command/claim-status-report/b4-report.ts";
export { filedByLine } from "./row-claim/command/claim-status-report/claimed-row-line.ts";
export { trackerFor } from "./row-claim/command/claim-status-report/tracker-lookup.ts";
export { claimNames, trackerClaimRefusal } from "./row-claim/held-row/claim-instance-state.ts";
export { sessionEligibility, sessionEligibilityReason } from "./row-claim/overlap/claim-b4-eligibility.ts";
export { adoptFor, claimCloneFor, implicitAdoptSession, predecessorGoneReading, worktreeFlagsReason } from "./row-claim/worktree/claim-worktree-creation.ts";
export { worktreeTargetReason } from "./row-claim/worktree/worktree-git-readings.ts";
export { worktreeCleanliness } from "./row-claim/worktree/worktree-git-readings/tree-cleanliness.ts";

/**
 * The "cannot tell" answer to whether this session's predecessor instance is confirmed gone: a pure stub for tests and for callers with no ledger to read.
 * Production reads the ledger through {@link predecessorGoneReading}, so the ordinary claim can reach the adoption its row promises.
 */
export function predecessorLivenessUnknown(): null {
  return null;
}

/**
 * Runs the command. Unknown flags are refused by name, because a flag this command silently discards is the worst place for a typo, and the pull loop rests on it; `--row=` is listed beside `--session` because the bare status read uses it.
 * The launch gate runs before any read, so a run from the primary checkout or a plain clone refuses with exit 2.
 * The stale-rule guard runs at this one choke point, before any verdict, since a refusal printed from a retired rule names a policy the org no longer has; `COULD NOT DETERMINE` with exit 2 is the outcome every consumer already classifies.
 */
export async function main() {
  refuseUnknownFlags(ROW_CLAIM_FLAGS, { entry: new URL("row-claim.ts", import.meta.url).href, command: "node packages/agent-org/src/row-claim.ts" });
  if (launchGate("row-claim") || isRefusedByStaleRule()) {
    process.exitCode = 2;
    return;
  }
  runCommand(process.argv.slice(2));
}

function isRefusedByStaleRule(): boolean {
  const stale = staleRuleReason({ compare: (sha) => rows().compareShaWithMain({ repo: INSTALLED_RULE_REPOSITORY, sha, run: (arguments_) => rows().ownRun(arguments_) }) });
  if (!stale) return false;
  process.stderr.write(`COULD NOT DETERMINE: ${stale}\n`);
  recordClaimRefusal(stale);
  return true;
}

/**
 * The command past its guards: `main` refuses unknown flags, the launch directory and a stale rule first. A test calls this, so it starts no program.
 * @param argv the command's arguments; the outcome is written to stdout and stderr, and its status to `process.exitCode`
 */
export function runCommand(argv: string[]) {
  const rowFlag = argv.find((a) => a.startsWith("--row="));
  if (rowFlag && argv[0] === rowFlag) {
    runRowStatus(Number(rowFlag.slice("--row=".length)), argv);
    return;
  }
  runModeCommand(argv);
}

function runModeCommand(argv: string[]) {
  const [mode, issueArgument, ...rest] = argv;
  const issueNumber = Number(issueArgument);
  if (!mode || !isRowNumber(issueNumber)) {
    refuseWithUsage();
    return;
  }
  runMode(mode, issueNumber, rest);
}

function runRowStatus(issueNumber: number, argv: string[]) {
  if (!isRowNumber(issueNumber)) {
    refuseWithUsage();
    return;
  }
  runStatus(issueNumber, trackerKeyOf(argv));
}

function isRowNumber(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function refuseWithUsage() {
  process.stderr.write(usage());
  process.exitCode = 2;
}

function runMode(mode: string, issueNumber: number, rest: string[]) {
  if (mode === "check") runStatus(issueNumber, trackerKeyOf(rest));
  else if (mode === "dispatch" || mode === "claim") runDispatchOrClaim({ mode, issueNumber, rest }, claimOrDispatch);
  else if (mode === "decline" || mode === "conflict") runDeclineOrConflict(mode, issueNumber, rest);
  else refuseWithUsage();
}

/**
 * Which write a dispatch or claim makes: a claim given a branch and worktree creates them first.
 * @param ask what is being asked
 * @param ask.mode the CLI's mode: `dispatch` or `claim`
 * @param ask.issueNumber the row's number
 * @param ask.mySession the session making the claim
 * @param flags the claim's options
 * @param flags.branch the branch to create the worktree on
 * @param flags.worktree the worktree to create
 * @param flags.blockedBy the raw `--blocked-by` value
 * @param flags.adopt the session whose tree is adopted
 * @param flags.tracker the declared tracker the row is in, when it is not the first
 * @param flags.clone the tracker's clone, which the worktree is made from
 */
function claimOrDispatch({ mode, issueNumber, mySession }: ClaimAsk, { branch, worktree, blockedBy, adopt, tracker, clone }: ClaimOptions): ClaimOutcome {
  if (mode === "dispatch") return dispatchRow(issueNumber, mySession, tracker ? { tracker } : {});
  const claimDependencies = { blockedBy, drained: drainedNow(), instance: instanceNow(mySession, issueNumber), persistent: isPersistentNow(mySession),
    ...(tracker && { tracker }) };
  if (branch && worktree) return claimWithWorktree(issueNumber, mySession, { branch, worktree, adopt, claimDeps: claimDependencies, ...(clone !== undefined && { clone }) });
  return claimRow(issueNumber, mySession, claimDependencies);
}
