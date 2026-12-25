/**
 * Decides whether a claim may proceed, runs the checks before its first write, and writes the claim labels and the record comment that follow.
 */
import { REPO } from "../project/project-identity.ts";
import { READY_LABEL, WAS_READY_LABEL } from "../queue/ready-label-audit.ts";
import { testsFirstOf } from "../pulls/merge-guard.ts";
import { runnerReason, laneReason, drainReason, oneRowReason } from "./runner-rule.ts";
import { readStandIns, type LaneStandIn } from "./lane-stand-in.ts";
import { readWaitRef } from "../work-gate/org-health.ts";
import { runBatch } from "../work-gate/reads/read-memo-and-exit.ts";
import { EMERGENCY_PRIORITY_LABEL } from "../work-gate/causes/rows-offer.ts";
import { CHAIRMAN_PRIORITY_LABEL } from "../work-gate/vocabulary.ts";
import { unmetWaitingFor } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { inBuildReason, lookupHeldRows } from "./own-pr-health-rule.ts";
import { resolveBlockedByOverride, blockedByExceptionNote } from "./blocked-by-rule.ts";
import { blockedByEdgeReason, lookupBlockedByEdge } from "./blocked-by-edge-rule.ts";
import { isRowsByLabelRead } from "../ticket-port/rows-by-label.ts";
import { recordOverrunRefusal } from "../readings/sweep-window.ts";
import { templateFieldsReason, lookupIssueBody } from "./template-fields-rule.ts";
import { scopeHash } from "../claims/claim-scope.ts";
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { BACKLOG_LABEL, SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { rows } from "../plugins/rows.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { NOTHING_REASON, claimGh, type IssueClaim } from "./claim-runners-and-vocabulary.ts";
import { claimStatus } from "./claim-record-reading.ts";
import { ensureLabelsExist, fetchLabels, claimRecordComment } from "./claim-release-and-decline.ts";
import { sessionEligibility, walkedNames } from "./claim-b4-eligibility.ts";
import type { WalkedPast } from "./claim-b4-eligibility.types.ts";

/**
 * Posts the claim record: the branch and worktree, in a comment, because neither fits in a label.
 * A claim that names neither posts the nothing-claim, `Claimed-nothing:`: it still has a time and a claimant, and a claim that wrote no record was skipped by the stall check on every tick. A release is spelled "released by" with no field, and the two states must not share a spelling.
 * @param issueNumber the row
 * @param given the record's fields
 * @param given.session the session that claimed the row
 * @param given.branch the branch the claim was given
 * @param given.worktree the worktree the claim was given
 * @param given.scope the scope hash the claim read
 * @param repo the tracker's repository, the first's when absent
 */
export function postClaimRecord(issueNumber: number, { session, branch, worktree, scope }: { session: string; branch?: string; worktree?: string; scope?: string | null; }, repo: string = REPO) {
  const body = claimRecordComment({ session, branch, worktree, scope, nothing: !branch && !worktree ? NOTHING_REASON : null });
  rows().postRowComment({ repo, row: issueNumber, body, run: claimGh });
}

/**
 * Posts the exception comment when an override actually fired. It is split out so that check does not add to the complexity of its caller.
 * @param issueNumber the row
 * @param blockedByNote the exception note, or `null` when no override fired
 * @param repo the tracker's repository, the first's when absent
 */
export function postBlockedByNoteIfAny(issueNumber: number, blockedByNote: string | null, repo: string = REPO) {
  if (blockedByNote) {
    rows().postRowComment({ repo, row: issueNumber, body: blockedByNote, run: claimGh });
  }
}

/**
 * A `run` that asks GitHub for a given row's reads once. One claim's checks each read the row they are about, so the same read would otherwise go out twice; a repeated read of the same arguments returns the first answer.
 * Only the pre-write checks are given this, because nothing after the first write may be answered from a snapshot taken before it. A read that throws is not remembered, so a failed read is retried, and a write is never passed through the cache.
 * @param run the function that runs the reads
 */
export function readsOnce(run: RowsRun): RowsRun {
  const answers: Map<string, string> = new Map();
  return (args) => (isRowRead(args) ? rememberedAnswer(answers, args, run) : run(args));
}

function isRowRead(args: string[]): boolean {
  return (args[0] === "issue" && (args[1] === "view" || args[1] === "list")) || isRowsByLabelRead(args)
    || (args[0] === "api" && /^repos\/[^/]+\/[^/]+\/issues\/\d+(\/comments)?(\?|$)/.test(args[1] ?? ""));
}

function rememberedAnswer(answers: Map<string, string>, args: string[], run: RowsRun): string {
  const key = JSON.stringify(args);
  const known = answers.get(key);
  if (known !== undefined) return known;
  const answer = run(args);
  answers.set(key, answer);
  return answer;
}

/**
 * Writes the claim's labels, after a read taken here confirms no other session holds the row.
 * The write is one set replacement, not an add and then a removal, because a removal-last order left the row carrying `ready` beside `in-progress` for as long as the second call did not run.
 * A set also carries every other label the row holds, so a label added since the read would be erased, and that could erase another session's claim; the list is therefore computed from a read taken here, and a claim by anyone else in it is refused.
 * GitHub offers no compare-and-set on labels, so the window narrows and never closes; the `completeClaim` re-read still backs off a race that lands in it. The label must exist before it is named, which happens before the read.
 * `ready` is seen only here, so the marker `declineRow` restores it from is decided on the read the write is computed from.
 * No `branch:` or `worktree:` label is built any more, because GitHub caps a label name at 50 characters; the two facts go in a claim comment instead.
 * @param issueNumber the row
 * @param args the claim's inputs
 * @param args.mySession the session claiming the row
 * @param args.extraLabels the labels written alongside `in-progress` and the session label
 * @param args.landed the writes so far, appended as they succeed
 * @param args.labelBatch asks the label creates together
 * @param args.repo the tracker's repository the labels are made in and set on, the first's when absent
 * @returns a refusal means NOTHING was written
 */
export function applyClaimLabels(issueNumber: number, { mySession, extraLabels, landed, labelBatch, repo = REPO }: { mySession: string; extraLabels: string[]; landed: string[]; labelBatch?: typeof runBatch; repo?: string; }): { refusal: string | null; } {
  const claimLabels = [CLAIM_LABEL, `${SESSION_PREFIX}${mySession}`, ...extraLabels];
  ensureLabelsExist([...claimLabels, WAS_READY_LABEL], { batch: labelBatch, repo });
  const fresh = fetchLabels(issueNumber, { repo });
  const decision = decideClaim(fresh.labels, mySession, standInFor(issueNumber, fresh));
  if (!decision.proceed) return { refusal: lateClaimRefusal(decision.reason) };
  setClaimLabels(issueNumber, { read: fresh.labels, claimLabels, landed, repo });
  return { refusal: null };
}

function lateClaimRefusal(reason: string): string {
  return `${reason} -- as read immediately before the label write, which a claim that `
    + "landed since the first read would otherwise have been erased by. Nothing was written.";
}

function setClaimLabels(issueNumber: number, { read, claimLabels, landed, repo }: { read: string[]; claimLabels: string[]; landed: string[]; repo: string; }) {
  const wasReady = read.includes(READY_LABEL);
  const labels = labelSetForClaim(read, wasReady ? [...claimLabels, WAS_READY_LABEL] : claimLabels);
  rows().setRowLabels({ repo, number: issueNumber, labels, run: claimGh });
  landed.push(`set the row's labels to ${labels.join(", ")} (\`${READY_LABEL}\` removed in the same write)`);
}

/**
 * Pure: given the labels read before this session's own claim attempt, should it proceed?
 * An unclaimed row is one a read has earned, never one a failed read defaulted to. A row already carrying this session's label is not a collision, since resuming your own claimed row must not read as someone else having it.
 * The reservation and lane checks come before the claimed check: a row can be `ready` and still reserved for one session, and an unclaimed row in somebody else's lane must not be takeable.
 * @param labelsBefore the labels read before the claim attempt
 * @param mySession the session asking
 * @param lane the row and the stand-ins that may pass its lane; absent for the merge guard's call, when no record is read
 * @param lane.row the row number
 * @param lane.standIns the stand-in records of spawns
 * @param lane.now the current time in milliseconds
 */
export function decideClaim(labelsBefore: string[], mySession: string, lane?: { row?: number; standIns?: readonly LaneStandIn[]; now?: number; }): { proceed: true; } | { proceed: false; reason: string; } {
  const reserved = runnerReason(labelsBefore, mySession);
  if (reserved) return { proceed: false, reason: reserved };

  const laneRefusal = laneReason(labelsBefore, mySession, lane);
  if (laneRefusal) return { proceed: false, reason: laneRefusal };

  const status = claimStatus(labelsBefore);
  if (!status.claimed) return { proceed: true };
  if (status.sessions.includes(mySession)) return { proceed: true };
  const by = status.sessions.length > 0 ? status.sessions.join(", ") : "someone (no session label recorded yet)";
  return { proceed: false, reason: `issue is already claimed by ${by}` };
}

/**
 * The stand-in records handed to `decideClaim`, for an open row only: an unread state is not verified closed.
 * @param issueNumber the row
 * @param issue the row as read
 */
export function standInFor(issueNumber: number, issue: IssueClaim): { row?: number; standIns?: readonly LaneStandIn[]; } {
  return issue.state === "CLOSED" ? {} : { row: issueNumber, standIns: readStandIns() };
}

/**
 * The whole label list a claim leaves the row carrying, computed from the labels read immediately before the write: everything the row holds stays, `ready` and `backlog` go, since a claim leaves the row in exactly one state, and each of `add` joins unless the row has it.
 * Keeping what is there makes the dispatched-to-started resume safe as a set: the row already holds `in-progress`, its session and `was-ready`, so they are passed through rather than re-added.
 * @param labels the labels read before the write
 * @param add the labels the claim adds
 */
export function labelSetForClaim(labels: readonly string[], add: readonly string[]): string[] {
  const kept = labels.filter((label) => label !== READY_LABEL && label !== BACKLOG_LABEL);
  return [...kept, ...add.filter((label) => !kept.includes(label))];
}

/**
 * A persistent seat is a conversation, not an engineer, so it is refused every claim, resumed or new. The offer alone is not the limit: a seat told to claim by hand goes around any router, so the claim refuses it too.
 * @param mySession the session asking
 * @param given the session's roster flags
 * @param given.persistent whether the roster marks the session a persistent seat
 * @returns a refusal reason, or null if `mySession` may claim
 */
export function persistentReason(mySession: string, { persistent }: { persistent: boolean; }): string | null {
  if (!persistent) return null;
  return `${mySession} is a PERSISTENT seat (\`"persistent": true\` in the roster's sessions.json, #3415): a standing conversation `
    + "that is never cleared and is never offered a row or a work order. It claims no row; ask `product-manager` to route the "
    + "work to an engineer.";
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
  const { issueNumber, before, repo = REPO, testsFirst = false } = inputs;
  const body = lookupIssueBody(issueNumber, { run: preWrite, repo });
  const rowRefusal = bodyRefusal(body, issueNumber, { enabled: testsFirst }) || edgeRefusal(issueNumber, preWrite, repo);
  if (rowRefusal) return { refusal: { claimed: false, reason: rowRefusal }, blockedByNote: null, scope: null };
  const outcome = claimantOutcome({ ...inputs, body, repo, preWrite }, before.labels);
  if ("refusal" in outcome) return outcome;
  return { refusal: null, blockedByNote: outcome.blockedByNote, scope: body === null ? null : scopeHash(body) };
}

type PreWriteInputs = {
  issueNumber: number; mySession: string; before: { labels: string[]; }; drained: readonly string[];
  instance: { spare: boolean; rows: readonly number[]; }; adoptedBranch?: string; blockedBy?: string; repo?: string; testsFirst?: boolean;
};

type PreWriteVerdict = { refusal: { claimed: false; reason: string; } | null; blockedByNote: string | null; scope: string | null; };

function bodyRefusal(body: string | null, issueNumber: number, { enabled }: { enabled: boolean; }): string | null {
  if (body === null) return null;
  return templateFieldsReason(body, issueNumber) || testsFirstClaimReason(body, issueNumber, { enabled });
}

function edgeRefusal(issueNumber: number, preWrite: RowsRun, repo: string): string | null {
  const blockedRow = lookupBlockedByEdge(issueNumber, { run: preWrite, repo });
  return blockedByEdgeReason(blockedRow, repo === REPO ? {} : { repo });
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
 * @param given.instance.spare whether the instance is a spare
 * @param given.instance.rows the rows the instance holds or has held
 * @param given.body the row's body, when it could be read
 * @param given.repo the tracker the row lives in
 * @param given.adoptedBranch the branch of the tree `--adopt` resumes
 * @param given.blockedBy the raw `--blocked-by` value
 * @param given.preWrite the claim's read-once run
 */
export function newRowOutcome({ mySession, drained, issueNumber, instance, body, repo, adoptedBranch, blockedBy, preWrite }: { mySession: string; drained: readonly string[]; issueNumber: number; instance: { spare: boolean; rows: readonly number[]; }; body: string | null; repo: string; adoptedBranch?: string; blockedBy?: string; preWrite: RowsRun; }): { refusal: { claimed: false; reason: string; }; blockedByNote: null; scope: null; } | { blockedByNote: string | null; } {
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
export function testsFirstClaimReason(body: string, issueNumber: number, { enabled }: { enabled: boolean; }): string | null {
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
 * @param deps the reads the override makes
 * @param deps.ghRun the run the reads are handed
 * @param deps.repo the tracker the row lives in
 */
export function eligibilityWithBlockedBy({ issueNumber, mySession, ineligible, blockedBy }: { issueNumber: number; mySession: string; ineligible: string; blockedBy: string | undefined; }, deps: { ghRun: (args: string[]) => string; repo?: string; }): { proceed: true; blockedByNote: string | null; } | { proceed: false; reason: string; } {
  if (!blockedBy) return { proceed: false, reason: ineligible };
  const repo = deps.repo ?? REPO;
  if (!ownRowInBuild(issueNumber, mySession, { run: deps.ghRun, repo })) return { proceed: false, reason: ineligible };
  const override = resolveBlockedByOverride(null, blockedBy, { run: deps.ghRun, repo });
  if (!override.ok) {
    return { proceed: false,
      reason: `${ineligible} (--blocked-by=${blockedBy} did not apply: ${override.reason})` };
  }
  return { proceed: true, blockedByNote: blockedByExceptionNote(override) };
}

function ownRowInBuild(issueNumber: number, mySession: string, { run, repo }: { run: (args: string[]) => string; repo: string; }): string | null {
  const heldRows = lookupHeldRows(mySession, issueNumber, { run, repo });
  return heldRows === null ? null : inBuildReason(heldRows, Date.now(), { repo });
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
