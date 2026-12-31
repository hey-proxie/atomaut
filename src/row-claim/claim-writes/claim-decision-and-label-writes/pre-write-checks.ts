/**
 * Everything a claim checks about the row and the claimant before its first write, read through a run that asks GitHub once.
 */

import { unmetWaitingFor } from "../../../claim-stall/stall-causes-and-claim-readings.ts";
import { scopeHash } from "../../../claims/claim-scope.ts";
import { testsFirstOf } from "../../../merge-guard/safety-verdict.ts";
import type { RowsRun } from "../../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { REPO } from "../../../project/project-identity.ts";
import { recordOverrunRefusal } from "../../../readings/sweep-window.ts";
import { isRowsByLabelRead } from "../../../ticket-port/rows-by-label.ts";
import { EMERGENCY_PRIORITY_LABEL } from "../../../work-gate/causes/rows-offer.ts";
import { readWaitRef } from "../../../work-gate/org-health/wait-reads-and-hold-lifts.ts";
import { CHAIRMAN_PRIORITY_LABEL } from "../../../work-gate/vocabulary.ts";
import { claimStatus } from "../../claim-record-reading.ts";
import { blockedByEdgeReason, lookupBlockedByEdge } from "../../eligibility/blocked-by-edge-rule.ts";
import { blockedByExceptionNote, resolveBlockedByOverride } from "../../eligibility/blocked-by-rule.ts";
import { drainReason, oneRowReason } from "../../eligibility/runner-rule.ts";
import { lookupIssueBody, templateFieldsReason } from "../../eligibility/template-fields-rule.ts";
import { inBuildReason } from "../../held-row/own-pr-health-rule.ts";
import { lookupHeldRows } from "../../held-row/own-pr-health-rule/held-row-facts.ts";
import { sessionEligibility, walkedNames } from "../../overlap/claim-b4-eligibility.ts";
import type { WalkedPast } from "../../overlap/claim-b4-eligibility.types.ts";
import type { BlockedByEligibility, EligibilityDependencies, EligibilityInput, HeldRowsRead, PreWriteInputs, PreWriteVerdict, RowOutcome, RowOutcomeInput, TestsFirstSetting } from "./pre-write-checks.types.ts";

/**
 * A `run` that asks GitHub for a given row's reads once. One claim's checks each read the row they are about, so the same read would otherwise go out twice; a repeated read of the same arguments returns the first answer.
 * Only the pre-write checks are given this, because nothing after the first write may be answered from a snapshot taken before it. A read that throws is not remembered, so a failed read is retried, and a write is never passed through the cache.
 * @param run the function that runs the reads
 */
export function readsOnce(run: RowsRun): RowsRun {
  const answers: Map<string, string> = new Map();
  return (commandArguments) => (isRowRead(commandArguments) ? rememberedAnswer(answers, commandArguments, run) : run(commandArguments));
}

function isRowRead(commandArguments: string[]): boolean {
  return (commandArguments[0] === "issue" && (commandArguments[1] === "view" || commandArguments[1] === "list")) || isRowsByLabelRead(commandArguments)
    || (commandArguments[0] === "api" && /^repos\/[^/]+\/[^/]+\/issues\/\d+(\/comments)?(\?|$)/.test(commandArguments[1] ?? ""));
}

function rememberedAnswer(answers: Map<string, string>, commandArguments: string[], run: RowsRun): string {
  const key = JSON.stringify(commandArguments);
  const known = answers.get(key);
  if (known !== undefined) return known;
  const answer = run(commandArguments);
  answers.set(key, answer);
  return answer;
}

/**
 * Everything a claim checks before it writes: the template fields, the row's own `blockedBy` edge and, for a new row, B2 and B4. It runs twice under `readWithFirstWaveTogether`, first as a rehearsal against empty answers to see which reads it makes first, so it writes nothing and says nothing on that run; that is what makes the second run safe.
 * The template fields and the `blockedBy` edge are properties of the row, not of who claims it, so they are checked on every attempt, resumed or new. The session-eligibility questions ask whether this session may start any new row, so they are skipped when resuming a row it already holds.
 * The scope is the hash of the body the template check read, so the record names the row as it was checked; it is `null` when the body could not be read.
 * @param inputs the claim's inputs
 * @param inputs.issueNumber the row
 * @param inputs.mySession the session claiming the row
 * @param inputs.before the row's labels before the claim
 * @param inputs.before.labels the row's labels
 * @param inputs.drained the roles the drain holds back now
 * @param inputs.instance what the asking session's instance holds or has held
 * @param inputs.instance.spare whether the instance is a spare
 * @param inputs.instance.rows the rows the instance holds or has held
 * @param inputs.adoptedBranch the branch of the tree `--adopt` resumes
 * @param inputs.blockedBy the raw `--blocked-by` value
 * @param inputs.repo the tracker the row lives in
 * @param inputs.testsFirst whether the project requires tests to be written first
 * @param preWrite the claim's read-once run
 * @returns the refusal, if any, the blocked-by note, and the scope
 */
export function preWriteChecks(inputs: PreWriteInputs, preWrite: RowsRun): PreWriteVerdict {
  const { issueNumber, before, repo: repository = REPO, testsFirst = false } = inputs;
  const body = lookupIssueBody(issueNumber, { run: preWrite, repo: repository });
  const rowRefusal = bodyRefusal(body, issueNumber, { enabled: testsFirst }) || edgeRefusal(issueNumber, preWrite, repository);
  if (rowRefusal) return { refusal: { claimed: false, reason: rowRefusal }, blockedByNote: null, scope: null };
  const outcome = claimantOutcome({ ...inputs, body, repo: repository, preWrite }, before.labels);
  if ("refusal" in outcome) return outcome;
  return { refusal: null, blockedByNote: outcome.blockedByNote, scope: body === null ? null : scopeHash(body) };
}

function bodyRefusal(body: string | null, issueNumber: number, { enabled }: TestsFirstSetting): string | null {
  if (body === null) return null;
  return templateFieldsReason(body, issueNumber) || testsFirstClaimReason(body, issueNumber, { enabled });
}

function edgeRefusal(issueNumber: number, preWrite: RowsRun, repository: string): string | null {
  const blockedRow = lookupBlockedByEdge(issueNumber, { run: preWrite, repo: repository });
  return blockedByEdgeReason(blockedRow, repository === REPO ? {} : { repo: repository });
}

function claimantOutcome(asked: Parameters<typeof newRowOutcome>[0], labels: string[]): ReturnType<typeof newRowOutcome> {
  if (claimStatus(labels).sessions.includes(asked.mySession)) return { blockedByNote: null };
  return newRowOutcome(asked);
}

/**
 * Decides whether a claim may take a row, for a session that does not already hold it. A drained role and a spare holding another row are refused a new row, since resuming one is not a new row.
 * A row whose `Waiting-for:` is not yet true is refused, since taking it would hold the slot for the length of the wait; a resume is not refused, because the holder is there.
 * A priority row that B4 let past holders says so on the row, in the note a `--blocked-by` exception already leaves. A refusal on a swept Region is the sweep-overrun failure, recorded only at the final verdict, so a chairman's yield lets it past.
 * @param given the claim's inputs
 * @param given.mySession the session claiming the row
 * @param given.drained the roles the drain holds back now
 * @param given.issueNumber the row
 * @param given.instance what the asking session's instance holds or has held
 * @param given.body the row's body, when it could be read
 * @param given.repo the tracker the row lives in
 * @param given.adoptedBranch the branch of the tree `--adopt` resumes
 * @param given.blockedBy the raw `--blocked-by` value
 * @param given.preWrite the claim's read-once run
 */
export function newRowOutcome({ mySession, drained, issueNumber, instance, body, repo, adoptedBranch, blockedBy, preWrite }: RowOutcomeInput): RowOutcome {
  const drain = drainReason(mySession, drained); if (drain) return { refusal: { claimed: false, reason: drain }, blockedByNote: null, scope: null };
  const oneRow = oneRowReason(mySession, issueNumber, instance); if (oneRow) return { refusal: { claimed: false, reason: oneRow }, blockedByNote: null, scope: null };
  const unmet = unmetWaitingFor(body, repo, (ref) => readWaitRef(ref, preWrite)); if (unmet !== null) return { refusal: { claimed: false, reason: `\`Waiting-for: ${unmet}\` is not yet true: the row cannot be finished until it is, and a claim on it is released again. Claim it once the condition holds.` }, blockedByNote: null, scope: null };
  const { reason: ineligible, walked, emergency } = sessionEligibility(issueNumber, mySession, { ghRun: preWrite, adoptedBranch, repo });
  const note = walkedPastNote(issueNumber, walked, emergency);
  const eligibility = ineligible ? eligibilityWithBlockedBy({ issueNumber, mySession, ineligible, blockedBy }, { ghRun: preWrite, repo }) : null;
  if (eligibility?.proceed === false) { recordOverrunRefusal(eligibility.reason, { issueNumber, reads: { run: preWrite, repo } }); return { refusal: { claimed: false, reason: eligibility.reason }, blockedByNote: null, scope: null }; }
  return { blockedByNote: eligibility === null ? note : eligibility.blockedByNote };
}

/**
 * A row that says `Tests-first:` must name a test file, because the worker's first commit adds those tests unchanged, and a row that names none gives a small model a spec with no oracle. Unmarked rows are exempt by saying nothing.
 * @param body the row's body
 * @param issueNumber the row
 * @param given the check's switch
 * @param given.enabled whether the check runs, which `rows.testsFirst` turns on
 * @returns the refusal, or `null` when the row is claimable
 */
export function testsFirstClaimReason(body: string, issueNumber: number, { enabled }: TestsFirstSetting): string | null {
  if (!enabled) return null;
  const { marked, paths } = testsFirstOf(body);
  if (!marked || paths.length > 0) return null;
  return `row #${issueNumber} says \`Tests-first:\` and names no test file. Write the path of the test file the worker must make pass `
    + "(`Tests-first: <path>.test.ts`), land it as the row's tests, then claim -- or remove the line if this row is a decomposition, "
    + "investigation or fleet row, which stay unmarked.";
}

/**
 * #741: does `--blocked-by=#N` change an otherwise-refusing `ineligible` verdict into a proceed? Pulled
 * out of `writeRowLabels` to keep that function's own complexity below the lint gate, matching this
 * file's own established pattern (`declineOwnershipReason`, `declineRemoveLabels`) for exactly this
 * reason.
 *
 * This re-runs `lookupOwnPrHealth`/`ownPrHealthReason` itself, rather than reading `sessionEligibilityReason`'s
 * `ineligible` string apart -- that function returns one string for B2, B4 and #1886's `blockedBy`-edge
 * check alike, and the override must never apply to the other two (a file-overlap refusal, or a refusal
 * from the ROW'S OWN `blockedBy` edge, has nothing to do with the claimant's own PR being unhealthy -- see
 * `blocked-by-edge-rule.ts`'s own header for why that one gets no override at all). The `blockedBy`
 * PARAMETER here is the raw `--blocked-by=#N` FLAG VALUE, unrelated to the row's own GitHub `blockedBy`
 * edge despite the shared name -- one is an override argument a session types, the other is state GitHub
 * records on the issue. A flag value present while the refusal is NOT a B2 one, or absent entirely, is a
 * plain pass-through of `ineligible`.
 *
 * A row in build has no open pull request to carry its measurement comment, so the override cannot fire on it; moving the comment onto the row would change what #741 asks for.
 * @param given the refusal's inputs
 * @param given.issueNumber the row
 * @param given.mySession the session asking
 * @param given.ineligible the refusal reason
 * @param given.blockedBy the raw `--blocked-by` flag value
 * @param dependencies the reads the override makes
 * @param dependencies.ghRun the run the reads are handed
 * @param dependencies.repo the tracker the row lives in
 */
export function eligibilityWithBlockedBy({ issueNumber, mySession, ineligible, blockedBy }: EligibilityInput, dependencies: EligibilityDependencies): BlockedByEligibility {
  if (!blockedBy) return { proceed: false, reason: ineligible };
  const repository = dependencies.repo ?? REPO;
  if (!ownRowInBuild(issueNumber, mySession, { run: dependencies.ghRun, repo: repository })) return { proceed: false, reason: ineligible };
  const override = resolveBlockedByOverride(null, blockedBy, { run: dependencies.ghRun, repo: repository });
  if (!override.ok) {
    return { proceed: false,
      reason: `${ineligible} (--blocked-by=${blockedBy} did not apply: ${override.reason})` };
  }
  return { proceed: true, blockedByNote: blockedByExceptionNote(override) };
}

function ownRowInBuild(issueNumber: number, mySession: string, { run, repo }: HeldRowsRead): string | null {
  const heldRows = lookupHeldRows(mySession, issueNumber, { run, repo });
  return heldRows === null ? null : inBuildReason(heldRows, { repo });
}

/**
 * The comment a claim that went ahead over holders leaves on the row, so the rebase order has something to read; `null` when it walked past nobody.
 * @param issueNumber the row
 * @param walked the holders the claim walked past
 * @param emergency the incident a `priority:emergency` yield was for, or `null`
 */
export function walkedPastNote(issueNumber: number, walked: WalkedPast[], emergency: string | null = null): string | null {
  if (walked.length === 0) return null;
  if (emergency !== null) {
    return `**B4 yielded to an emergency row (agent-org#989).** #${issueNumber} carries \`${EMERGENCY_PRIORITY_LABEL}\`, which the gate honours for ${emergency}, and overlaps `
      + `${walkedNames(walked)}, none of which is itself a priority row. The claim went ahead; each of those REBASES ONTO THIS ROW when it lands. `
      + "Two priority rows still exclude each other, and every other check stood.";
  }
  return `**B4 yielded to the chairman's row (#4793).** #${issueNumber} carries \`${CHAIRMAN_PRIORITY_LABEL}\`, added by the chairman's own login, and overlaps `
    + `${walkedNames(walked)}, none of which is itself a chairman row. The claim went ahead; each of those REBASES ONTO THIS ROW when it lands. `
    + "Two chairman rows still exclude each other, and every other check stood.";
}
