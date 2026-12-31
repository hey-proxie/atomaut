// @ts-check
/**
 * Each refusal rule lives in its own module under `merge-guard/`, and this file keeps only the entry point and the composition.
 * Every name a rule module owns is re-exported here, since existing importers depend on it.
 * Imports stay relative, not the package specifier, since a pre-install entry must load this file without a build.
 * It never reads `mergeStateStatus`, which cannot tell a passed check from one that never ran, and `merge-guard.test.ts` asserts that it does not.
 * The shared modules (`reason-kind.ts`, `lookups.ts`, `reconciliation.ts`) are not split per rule, since that would state each fact twice.
 */
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import { factOf, isUnreadable } from "../lib/unreadable.ts";
import { ancestryReason } from "../merge-guard/ancestry-rule.ts";
import { approvalHeadReasons } from "../merge-guard/approval-head-rule.ts";
import { lookupArmedPrStatus, racesAnArmedMerge } from "../merge-guard/armed-race-rule.ts";
import { baseReason } from "../merge-guard/base-rule.ts";
import { checkReasons } from "../merge-guard/checks-rule.ts";
import { applyAllowClaimedClose, closingClaimReasons } from "../merge-guard/claimed-row-rule.ts";
import { headTipMismatchReason } from "../merge-guard/head-tip-rule.ts";
import { lookup, lookupApprovalFacts, lookupBranchTip, lookupCheckRuns, lookupClosingIssues, lookupRequiredContexts } from "../merge-guard/lookups.ts";
import { prHoldReasons } from "../merge-guard/pr-hold-rule.ts";
import { agreementLogPath, appendJsonl, latestVerdictFor, realOutcomeFor, reconcile, recordVerdict, verdictLogPath } from "../merge-guard/reconciliation.ts";
import { stalenessReason } from "../merge-guard/staleness-rule.ts";
import { delegates } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import type { ArmedPrNumber, MergeFacts, MergeOutcomeReport, MergeReadiness, ReadinessFacts } from "./merge-guard.types.ts";

const reads = delegates("pullForCiGate", "pullForGuard", "mainTipDateOf", "behindByOf", "pullOutcomeOf");

export { ancestryReason } from "../merge-guard/ancestry-rule.ts";
export { approvalHeadReasons } from "../merge-guard/approval-head-rule.ts";
export { lookupArmedPrStatus, racesAnArmedMerge } from "../merge-guard/armed-race-rule.ts";
export { baseReason } from "../merge-guard/base-rule.ts";
export { checkReasons, SATISFIED } from "../merge-guard/checks-rule.ts";
export { claimedCloseCoveredBy, closingClaimReasons } from "../merge-guard/claimed-row-rule.ts";
export { headTipMismatchReason } from "../merge-guard/head-tip-rule.ts";
export { gh, lookup, lookupApprovalFacts, lookupBranchTip, lookupCheckRuns, lookupClosingIssues, lookupRequiredContexts } from "../merge-guard/lookups.ts";
export { prHoldReasons } from "../merge-guard/pr-hold-rule.ts";
export { reasonKind } from "../merge-guard/reason-kind.ts";
export { agreementLogPath, appendJsonl, gitCommonDirectory, latestVerdictFor, realOutcomeFor, reconcile, recordVerdict, verdictLogPath } from "../merge-guard/reconciliation.ts";
export { stalenessReason } from "../merge-guard/staleness-rule.ts";

import { EXIT, lookupTestsFirstFacts, mergeSafetyVerdict, testsFirstEditReasons } from "../merge-guard/safety-verdict.ts";
export { closedRowsOf, lookupTestsFirstFacts, mergeSafetyVerdict, readTestsFirstFlag, testsFirstEditReasons, testsFirstFlagOf, testsFirstOf } from "../merge-guard/safety-verdict.ts";
export type { TestsFirstFacts } from "../ticket-port/tests-first-reads.ts";

const USAGE = "Usage: node packages/agent-org/src/commands/pulls/merge-guard-cli.ts <pr-number> [--session=<name>] [--allow-claimed-close=<name>]\n"
    + "       node packages/agent-org/src/commands/pulls/merge-guard-cli.ts --reconcile <pr-number>\n"
    + "       node packages/agent-org/src/commands/pulls/merge-guard-cli.ts --ci-gate <pr-number>\n"
    + "       node packages/agent-org/src/commands/pulls/merge-guard-cli.ts --armed-check=<branch>\n"
    + "Answers whether that PR has actually been tested, by reading its check RUNS rather than\n"
    + "`mergeStateStatus` -- which reports CLEAN for a PR that has never run a check. `--reconcile`\n"
    + "compares the last recorded verdict against the PR's real, terminal outcome (#188). `--ci-gate` is\n"
    + "the narrower, self-reference-safe check a required CI job runs against its own commit (#298).\n"
    + "`--armed-check` asks whether pushing to this branch right now would race an already-green,\n"
    + "already-armed merge (#386).";

/**
 * Exit 0 is READY, 1 REFUSED and 2 CANNOT ASK. CANNOT ASK is inconclusive, never fine: reporting an unaskable question as clean is how "verified" comes to mean "unexamined".
 */
export function main(): number {
  refuseUnknownFlags(["--reconcile", "--session", "--allow-claimed-close", "--ci-gate", "--armed-check"],
    { entry: new URL("../commands/pulls/merge-guard-cli.ts", import.meta.url).href, command: "node packages/agent-org/src/commands/pulls/merge-guard-cli.ts" });
  const armedBranch = flagValue(process.argv, "armed-check");
  if (armedBranch !== undefined) return armedCheckCommand(armedBranch);
  const number = process.argv.slice(2).find((argument) => /^\d+$/.test(argument));
  if (!number) refuseMissingNumber();
  if (process.argv.includes("--reconcile")) return reconcileCommand(Number(number));
  if (process.argv.includes("--ci-gate")) return ciGateCommand(Number(number));
  return mergeCommand(Number(number));
}

function refuseMissingNumber(): never {
  throw new CommandStopError(USAGE, EXIT.CANNOT_ASK);
}

function mergeCommand(number: number): number {
  const session = flagValue(process.argv, "session") ?? null;
  const allowClaimedClose = readAllowClaimedClose();
  const factsResult = facts(number);
  const verdict = mergeReadiness({ ...factsResult, session });
  recordVerdict(verdictLogPath(), number, verdict);
  for (const note of verdict.notes) console.error(note);
  const { overridden, remaining } = applyAllowClaimedClose(verdict, factsResult.closes ?? [], allowClaimedClose);
  return reportMergeOutcome({ number, verdictCode: verdict.code, overridden, remaining, allowClaimedClose });
}

function reportMergeOutcome({ number, verdictCode, overridden, remaining, allowClaimedClose }: MergeOutcomeReport): number {
  reportOverrides(overridden, allowClaimedClose);
  const code = verdictCode === EXIT.CANNOT_ASK ? EXIT.CANNOT_ASK
    : (remaining.length > 0 ? EXIT.REFUSED : EXIT.READY);
  if (code === EXIT.READY) {
    console.log(`#${number} is tested: based on main, every required context present and concluded, and `
      + "this head CONTAINS main's tip -- so what ran, ran against the code it is about to join.");
  } else if (code === EXIT.REFUSED) {
    console.error(`REFUSING #${number}:\n${remaining.map((r) => `- ${r}`).join("\n")}`);
  }
  return code;
}

function reportOverrides(overridden: string[], allowClaimedClose: string | null): void {
  for (const reason of overridden) {
    console.error(`OVERRIDDEN by --allow-claimed-close=${allowClaimedClose}: ${reason}`);
  }
}

/**
 * `--allow-claimed-close=<name>`'s value, refusing (never silently) a bare boolean -- #249's follow-up,
 * 2026-09-07: it must be a CHECKABLE claim naming who was confirmed with, not an honor system.
 *
 * KEPT HERE, not in `claimed-row-rule.ts`, deliberately -- #455: this is the one place in that rule's
 * whole surface that touches `process.argv` directly, and this file already reads argv and already calls
 * `refuseUnknownFlags` for the entire command. Moving it into the rule module would make that module a
 * second, untracked CLI entry point -- `cli-flags.test.ts`'s argv-reading census discovers exactly this
 * shape and failed on it the first time this was tried, correctly.
 * @returns
 */
function readAllowClaimedClose(): string | null {
  if (process.argv.includes("--allow-claimed-close") && flagValue(process.argv, "allow-claimed-close") === undefined) {
    throw new CommandStopError("--allow-claimed-close requires a value naming who you confirmed with:\n"
      + "  --allow-claimed-close=<session>\n"
      + "A bare boolean was refused on purpose: it must be a CHECKABLE claim, not an honor system.", EXIT.CANNOT_ASK);
  }
  return flagValue(process.argv, "allow-claimed-close") ?? null;
}

/**
 * `--armed-check=<branch>`: is THIS branch's own open PR armed with auto-merge AND already green?
 * #386's pre-push wiring calls this on the pushing branch itself -- never a PR number, since the hook
 * only ever knows its own branch, not whether a PR exists for it yet.
 * `status` is non-null where it is cast, since `racesAnArmedMerge(null)` is false.
 * @param branch the branch being pushed
 */
function armedCheckCommand(branch: string): number {
  const status = lookupArmedPrStatus(branch);
  if (racesAnArmedMerge(status)) refuseArmedRace(status);
  if (status === null) {
    console.log("could not ask GitHub about this branch's PR -- allowing (a race guard fails open).");
  }
  return EXIT.READY;
}

function refuseArmedRace(status: ReturnType<typeof lookupArmedPrStatus>): never {
  throw new CommandStopError(`REFUSING: #${(status as ArmedPrNumber).number} is armed and its gate `
    + "is already green -- pushing now risks racing a merge that can complete before this push "
    + "finishes (#386), stranding the commit on a branch nothing can find afterward. Wait a moment "
    + "and push again once the merge has landed, or if this is deliberate:\n"
    + '  A11Y_ALLOW_ARMED_PUSH="<why>" git push ...', EXIT.REFUSED);
}

/**
 * Narrow on `record`, never on `code`: `code` is a plain number in both branches of `reconcile`'s return, so comparing it to `EXIT.READY` cannot tell them apart. The `@ts-check` at the top of this file is what catches a wrong narrowing, so it stays.
 * @param number the PR's number
 */
function reconcileCommand(number: number): number {
  const recordedVerdict = latestVerdictFor(verdictLogPath(), number);
  const pr = reads.pullOutcomeOf({ repo: REPO, number });
  const result = reconcile({ prNumber: number, recordedVerdict, realOutcome: realOutcomeFor(pr.state), resolvedAt: pr.mergedAt ?? pr.closedAt ?? null });
  if (result.record === null) {
    console.error(`CANNOT RECONCILE #${number}: ${result.reason}`);
    return result.code;
  }
  appendJsonl(agreementLogPath(), result.record);
  reportAgreement(number, result.record);
  return EXIT.READY;
}

function reportAgreement(number: number, record: NonNullable<ReturnType<typeof reconcile>["record"]>) {
  console.log(`#${number}: guard said ${record.guardVerdict} `
    + `(${record.guardReasonKinds.join(", ") || "no reasons"}), the platform's real outcome was `
    + `${record.realOutcome} — ${record.agreement}.`);
}

function facts(number: number) {
  const { pr, prLabels, body, author } = reads.pullForGuard({ repo: REPO, number });
  const required = lookupRequiredContexts();
  const runs = lookupCheckRuns(pr.headRefOid);
  const mainTipIso = lookup(() => reads.mainTipDateOf({ repo: REPO }));
  const behindBy = lookup(() => reads.behindByOf({ repo: REPO, head: pr.headRefOid }));
  const branchTip = lookupBranchTip(pr.headRefName);
  const closes = lookupClosingIssues(number);
  const approvals = lookupApprovalFacts(number, pr.headRefOid);
  const testsFirst = lookupTestsFirstFacts({ number, head: pr.headRefOid, author, body });
  return { pr, required, runs, mainTipIso, behindBy, branchTip, closes, prLabels, approvals, testsFirst };
}

function ciGateCommand(number: number): number {
  const verdict = mergeSafetyVerdict(ciGateFacts(number));
  if (verdict.code === EXIT.READY) {
    console.log(`#${number} is safe to auto-arm: this head matches what GitHub recorded (#294).`);
  } else {
    console.error(`REFUSING to auto-arm #${number}:\n${verdict.reasons.map((r) => `- ${r}`).join("\n")}`);
  }
  return verdict.code;
}

/**
 * The facts it reads ask nothing about this run's own sibling check-runs, on purpose, and no required-contexts or check-runs lookup is made, so it is cheaper than `facts()`.
 * Reads go through REST, not `gh pr view`, because that spends the shared GraphQL pool, and `gate` is the only required context here: an unanswerable gate stops the queue.
 * `prLabels` is `null` when the read failed, never `[]`: an empty list means nobody holds the PR, and a failed lookup means nobody looked.
 * @param number the PR's number
 */
function ciGateFacts(number: number) {
  const { pr, prLabels, body, author } = reads.pullForCiGate({ repo: REPO, number });
  const branchTip = lookupBranchTip(pr.headRefName);
  const approvals = lookupApprovalFacts(pr.number, pr.headRefOid);
  const testsFirst = pr.state === "open"
    ? lookupTestsFirstFacts({ number: pr.number, head: pr.headRefOid, author, body })
    : undefined;
  return { pr, branchTip, prLabels: factOf(prLabels, "this PR's own labels (which say whether somebody is holding it)"), approvals, testsFirst };
}

/**
 * THE VERDICT, PURE — composes all eight rules so every state can be exercised without a network,
 * including the one no fixture gives you for free (a real run against a base that has since moved).
 *
 * Each input is a FACT somebody looked up; `null` means the lookup failed and is never treated as an
 * empty answer. `[]` and `null` are the difference between "nothing ran" and "I could not ask", and this
 * whole tool exists because two states that need opposite responses were being reported as one.
 * The lookups are non-null once `missingLookupsOf` returns nothing, but TS's narrowing does not follow a null check inside an array literal, so the casts below restate it.
 * @param facts the lookups and the session of this run
 * @param facts.pr the pull request as GitHub reports it
 * @param facts.pr.number the PR's number
 * @param facts.pr.state whether it is open, merged or closed
 * @param facts.pr.baseRefName the branch it targets
 * @param facts.pr.headRefOid the commit at its head
 * @param facts.required the required status checks for `main`, or null when they could not be read
 * @param facts.runs the check runs of the head, or null
 * @param facts.mainTipIso the current tip of `main`, or null
 * @param facts.behindBy how many commits of `main` the head lacks, or null
 * @param facts.branchTip the branch's real tip, or null
 * @param facts.closes the rows the PR would close, or null
 * @param facts.prLabels the PR's own labels, or null when the read failed
 * @param facts.session the session asking, if any
 * @param facts.approvals the reviews and the commits since each approval
 * @param facts.testsFirst the tests its rows name, its first commit and its reviews
 */
export function mergeReadiness(facts: MergeFacts): MergeReadiness {
  const { pr, required, runs, mainTipIso, behindBy, branchTip, closes, prLabels, session, approvals = undefined, testsFirst = undefined } = facts;
  const missingLookups = missingLookupsOf({ pr, required, runs, mainTipIso, behindBy, branchTip, closes, prLabels, approvals, testsFirst });
  if (missingLookups.length > 0 || isUnreadable(approvals) || isUnreadable(testsFirst)) return cannotSayReadiness(pr.number, missingLookups);
  const notes = pr.state === "OPEN" ? []
    : [`note: #${pr.number} is ${pr.state}, so this is a post-mortem rather than a merge decision.`];
  const reasons = readinessReasons({ pr, session, behindBy, approvals, testsFirst,
    knownRequired: required as string[], knownRuns: runs as NonNullable<MergeFacts["runs"]>, knownMainTipIso: mainTipIso as string,
    knownBranchTip: branchTip as string, knownCloses: closes as NonNullable<MergeFacts["closes"]>, knownPrLabels: prLabels as string[] });
  return { code: reasons.length > 0 ? EXIT.REFUSED : EXIT.READY, reasons, notes };
}

function cannotSayReadiness(number: number, missingLookups: (string | false)[]): MergeReadiness {
  return { code: EXIT.CANNOT_ASK, notes: [], reasons: [
    `CANNOT SAY whether #${number} is tested: could not read ${missingLookups.join("; ")}.\n`
    + "  This is INCONCLUSIVE, not clear. Re-run with a network and a `gh` credential.",
  ] };
}

function readinessReasons(facts: ReadinessFacts): string[] {
  const { pr, session, behindBy, approvals, testsFirst, knownRequired, knownRuns, knownMainTipIso, knownBranchTip, knownCloses, knownPrLabels } = facts;
  return [...baseReason(pr), ...headTipMismatchReason(pr, knownBranchTip),
    ...checkReasons(pr, knownRequired, knownRuns),
    ...ancestryReason(behindBy), ...stalenessReason(knownRuns, knownMainTipIso),
    ...closingClaimReasons(knownCloses, session), ...prHoldReasons(pr, knownPrLabels, session),
    ...(approvals ? approvalHeadReasons(pr.headRefOid, approvals) : []),
    ...(testsFirst ? testsFirstEditReasons(pr.number, testsFirst) : [])];
}

/**
 * The lookups that came back `null`, spelled as the CANNOT_ASK reason names them. A FAILED tip lookup is CANNOT_ASK, never READY -- `null` and "equal to headRefOid" are different
 * answers, the same distinction every other lookup here already draws (#294).
 * @param need the facts each lookup filled
 * @param need.pr the pull request
 * @param need.required the required status checks for `main`
 * @param need.runs the check runs for the head
 * @param need.mainTipIso the current tip of `main`
 * @param need.behindBy whether the head contains `main`'s tip
 * @param need.branchTip the branch's real tip
 * @param need.closes the rows the PR would close
 * @param need.prLabels the PR's own labels
 * @param need.approvals the PR's reviews and the commits since each approval
 * @param need.testsFirst the tests its rows name, its first commit and its reviews
 * @returns the missing lookups, in the order the reason names them
 */
function missingLookupsOf({ pr, required, runs, mainTipIso, behindBy, branchTip, closes, prLabels, approvals, testsFirst }: Omit<MergeFacts, "session">): (string | false)[] {
  return [
    required === null && "the required status checks for `main` (branch protection)", runs === null && `the check runs for head ${pr.headRefOid.slice(0, 10)}`, mainTipIso === null && "the current tip of `main`",
    behindBy === null && "whether this head contains `main`'s tip (the compare API)", branchTip === null && "the branch's real tip (`git ls-remote`)", closes === null && "which rows this PR would close (the closingIssuesReferences lookup)",
    prLabels === null && "this PR's own labels (which say whether somebody is holding it)", isUnreadable(approvals) && approvals.unreadable, isUnreadable(testsFirst) && testsFirst.unreadable,
  ].filter(Boolean);
}
