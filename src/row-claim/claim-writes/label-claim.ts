/**
 * The claim's own writes on a row: the gate before them, the labels, the race back-off, the records and the Status move.
 * Imports are relative, never a package specifier: the claim is reachable from a pre-install entry.
 * `STARTED_LABEL` is what tells a claim from a dispatch.
 */

import { STARTED_LABEL } from "../../claims/claim-labels.ts";
import { assertNoLeakInArgv } from "../../lib/leak-patterns.ts";
import { readTestsFirstFlag } from "../../merge-guard/safety-verdict.ts";
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import type { ClaimGate, ClaimGateRequest, ClaimLabelsRequest, ClaimRowDependencies, ClaimWrites, CompletingClaimWrites, DispatchDependencies, RecordingClaimWrites, WriteRowDependencies } from "../../row-claim.types.ts";
import { readWithFirstWaveTogether, runBatch } from "../../work-gate/reads/read-memo-and-exit/first-wave-batch.ts";
import { claimStatus } from "../claim-record-reading.ts";
import { claimGh, CODE_HOST_COMMAND, defaultRun } from "../claim-runners-and-vocabulary.ts";
import type { ClaimOutcome } from "../claim-runners-and-vocabulary.types.ts";
import { applyClaimLabels, decideClaim, persistentReason, postBlockedByNoteIfAny, postClaimRecord, standInFor } from "./claim-decision-and-label-writes.ts";
import { preWriteChecks, readsOnce } from "./claim-decision-and-label-writes/pre-write-checks.ts";
import { moveProjectStatus } from "./claim-project-status.ts";
import { withLandedWrites } from "./claim-release-and-decline.ts";
import { fetchLabels } from "./claim-release-and-decline/row-read.ts";

/**
 * Claims a row and marks it started. A worker pulling a row with no prior dispatch goes straight from unclaimed to started; one beginning a row `dispatchRow` already marked goes from dispatched to started.
 * `branch` and `worktree` are optional, because not every claimed row changes code, and neither may exist when `started` is written.
 * `blockedBy` releases B2 only, when the claimant's own open pull request carries a qualifying comment and the row it names is open.
 * @param issueNumber the row to claim
 * @param mySession the session claiming it
 * @param dependencies the reads and writes it makes, all optional
 * @param dependencies.run the function that runs `gh` for the row's labels
 * @param dependencies.moveStatus moves the row's Status view
 * @param dependencies.branch the branch the worktree holds
 * @param dependencies.worktree the worktree the claim records
 * @param dependencies.blockedBy the raw `--blocked-by=#N` value
 * @param dependencies.drained the roles the drain holds back now
 * @param dependencies.instance what the asking session's instance holds or has held
 * @param dependencies.instance.spare whether the instance is a spare
 * @param dependencies.instance.rows the rows the instance holds or has held
 * @param dependencies.adoptedBranch the branch of the tree `--adopt` resumes, whose open pull request is the row's own work
 * @param dependencies.persistent whether the roster marks the session a persistent seat
 * @param dependencies.tracker the tracker the row lives in
 * @param dependencies.testsFirst whether the project requires tests to be written first
 *
 * It also writes `started`, so a row pulled with no prior dispatch goes straight from unclaimed to started, and a dispatched row goes to started without a second race window.
 */
export function claimRow(issueNumber: number, mySession: string, dependencies: ClaimRowDependencies = {}): ClaimOutcome {
  return writeRowLabels(issueNumber, { mySession, extraLabels: [STARTED_LABEL] }, dependencies);
}

/**
 * A label write is followed by a re-read, because a read before the write leaves a gap another session can fill; a collision is detected after the fact, never prevented, since GitHub has no compare-and-swap for labels.
 * The checks only read, so the reads they make first go out together, and nothing from the first write on is part of that. The `ready` label is removed in the same call, because a row cannot be both unclaimed and claimed; `runner:*` is never removed, because it records who the row was reserved for.
 * A failure from the first write on is a partial write, never "could not determine"; the checks above wrote nothing, so their failures propagate as they did.
 * `batch` and `labelBatch` are absent for a test's `run`, which stands for `gh` and sees its calls one at a time.
 * `drained` and `instance` absent mean none, so a caller that does not say is not refused for a fact it never asked about. `tracker` absent is the first tracker, and a claim there makes exactly the calls it always made.
 * @param issueNumber the row
 * @param claim who claims and with which labels
 * @param claim.mySession the session asking
 * @param claim.extraLabels labels written alongside `in-progress` and `session:<name>`: `[]` for a dispatch, `[STARTED_LABEL]` for a claim
 * @param dependencies the reads and writes it makes, all optional
 * @param dependencies.run the function that runs `gh`
 * @param dependencies.moveStatus moves the row's Status view
 * @param dependencies.branch the branch the worktree holds
 * @param dependencies.worktree the worktree the claim records
 * @param dependencies.blockedBy the raw `--blocked-by=#N` value
 * @param dependencies.drained the roles the drain holds back now
 * @param dependencies.instance what the asking session's instance holds or has held
 * @param dependencies.instance.spare whether the instance is a spare
 * @param dependencies.instance.rows the rows the instance holds or has held
 * @param dependencies.adoptedBranch the branch of the tree `--adopt` resumes
 * @param dependencies.persistent whether the roster marks the session a persistent seat
 * @param dependencies.batch answers the pre-write reads together
 * @param dependencies.labelBatch asks the label creates together, before the claiming write
 * @param dependencies.tracker the tracker the row lives in
 * @param dependencies.testsFirst whether the project requires tests to be written first
 */
function writeRowLabels(issueNumber: number, { mySession, extraLabels }: ClaimLabelsRequest, dependencies: WriteRowDependencies = {}): ClaimOutcome {
  const settings = withClaimDefaults(dependencies);
  const repository = settings.tracker?.repo ?? REPO;
  const gate = claimGate({ issueNumber, mySession, persistent: settings.persistent, repo: repository });
  if ("refusal" in gate) return gate.refusal;

  const { drained, instance, adoptedBranch, blockedBy, testsFirst } = settings;
  const facts = { issueNumber, mySession, before: gate.before, drained, instance, adoptedBranch, blockedBy, repo: repository, testsFirst };
  const checked = readWithFirstWaveTogether((together) => preWriteChecks(facts, readsOnce(leakGuarded(together))), { run: claimGh, batch: settings.batch });
  if (checked.refusal) return checked.refusal;
  return labelAndComplete(issueNumber, { ...settings, ...checked, mySession, extraLabels, repo: repository });
}

function withClaimDefaults({ run = defaultRun, moveStatus = moveProjectStatus, branch, worktree, blockedBy, drained = [],
  instance = { spare: false, rows: [] }, adoptedBranch, persistent = false,
  batch = defaultBatchFor(run),
  labelBatch = defaultBatchFor(run), tracker, testsFirst = readTestsFirstFlag() }: WriteRowDependencies) {
  return { moveStatus, branch, worktree, blockedBy, drained, instance, adoptedBranch, persistent, batch, labelBatch, tracker, testsFirst };
}

function leakGuarded(run: RowsRun): RowsRun {
  return (arguments_) => {
    assertNoLeakInArgv(CODE_HOST_COMMAND, arguments_);
    return run(arguments_);
  };
}

function labelAndComplete(issueNumber: number, writes: ClaimWrites): ClaimOutcome {
  const { mySession, extraLabels, labelBatch, repo } = writes;
  const sessionLabel = `${SESSION_PREFIX}${mySession}`;
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => {
    const { refusal } = applyClaimLabels(issueNumber, { mySession, extraLabels, landed, labelBatch, repo });
    if (refusal) return { claimed: false, reason: refusal };
    return completeClaim(issueNumber, { ...writes, sessionLabel, landed });
  });
}

function claimGate({ issueNumber, mySession, persistent, repo }: ClaimGateRequest): ClaimGate {
  const before = fetchLabels(issueNumber, { repo });
  const decision = decideClaim(before.labels, mySession, standInFor(issueNumber, before));
  if (!decision.proceed) return { refusal: { claimed: false, reason: decision.reason } };
  const notEngineer = persistentReason(mySession, { persistent });
  if (notEngineer) return { refusal: { claimed: false, reason: notEngineer } };
  return { before };
}

function defaultBatchFor(run: typeof defaultRun): typeof runBatch | undefined {
  return run === defaultRun ? runBatch : undefined;
}

/**
 * The claim after its labels landed: the verify, the race back-off, the records and the Status move. It is split out so every write here is recorded in `landed` as it succeeds.
 * A lost race backs off by removing only this session's own label and extras, never `in-progress`, which the other session's claim needs.
 * The claim-record comment and the exception note are posted only after the race check, so a claim that lost the race writes neither, and the branch and worktree go on the record only once the race is won.
 * The Status view moves in the same act as the label, since a view corrected only by a later sweep is wrong between sweeps; a claim this session holds completes even when the view cannot be moved, but a failed write is reported rather than folded into success.
 * @param issueNumber the row
 * @param writes the claim's inputs
 * @param writes.moveStatus moves the row's Status view
 * @param writes.mySession the session claiming the row
 * @param writes.sessionLabel the session's label on the row
 * @param writes.extraLabels the labels written alongside `in-progress`
 * @param writes.blockedByNote the note for a `blocked-by` edge, when there is one
 * @param writes.branch the branch the claim records
 * @param writes.worktree the worktree the claim records
 * @param writes.scope the scope hash the claim read
 * @param writes.landed the writes so far, appended as they succeed
 * @param writes.tracker the tracker the row lives in
 */
function completeClaim(issueNumber: number, writes: CompletingClaimWrites): ClaimOutcome {
  const repository = writes.tracker?.repo ?? REPO;
  const raced = backOffFromRace(issueNumber, writes, repository);
  if (raced !== null) return raced;
  recordClaimOnRow(issueNumber, writes, repository);
  return moveRowToInProgress(issueNumber, writes);
}

function backOffFromRace(issueNumber: number, { mySession, sessionLabel, extraLabels, landed }: CompletingClaimWrites, repository: string): ClaimOutcome | null {
  const after = fetchLabels(issueNumber, { repo: repository });
  const otherSessions = claimStatus(after.labels).sessions.filter((s) => s !== mySession);
  if (otherSessions.length === 0) return null;
  rows().editRowLabels({ repo: repository, number: issueNumber, remove: [sessionLabel, ...extraLabels], add: [], run: claimGh });
  landed.push(`backed off: removed labels ${[sessionLabel, ...extraLabels].join(", ")}`);
  return { claimed: false, reason: `lost a race to ${otherSessions.join(", ")} -- backed off` };
}

function recordClaimOnRow(issueNumber: number, { mySession, blockedByNote, branch, worktree, scope, landed }: RecordingClaimWrites, repository: string) {
  postBlockedByNoteIfAny(issueNumber, blockedByNote, repository);
  if (blockedByNote) landed.push("posted the exception note (--blocked-by, or the chairman row's B4 yield)");
  postClaimRecord(issueNumber, { session: mySession, branch, worktree, scope }, repository);
  landed.push(`posted the claim record (branch ${branch ?? "none"}, worktree ${worktree ?? "none"})`);
}

function moveRowToInProgress(issueNumber: number, { moveStatus, tracker }: ClaimWrites): ClaimOutcome {
  const statusResult = moveStatus(issueNumber, "In progress", tracker ? { tracker } : {});
  if (statusResult.moved) return { claimed: true, statusMoved: true };
  return { claimed: true, statusMoved: false, notOnBoard: statusResult.notOnBoard, statusReason: statusResult.reason };
}

/**
 * Marks a row taken the moment it is handed to a session, so a second dispatch in the same window sees it on the board rather than reading it unclaimed. It writes `in-progress` and the session label only: `started` is not set, so `check` can report "dispatched but not started".
 * @param issueNumber the row
 * @param mySession the session the row is handed to
 * @param dependencies the reads and writes it makes, all optional
 * @param dependencies.run the function that runs commands
 * @param dependencies.moveStatus moves the row's Status view
 * @param dependencies.tracker the tracker the row lives in
 */
export function dispatchRow(issueNumber: number, mySession: string, dependencies: DispatchDependencies = {}) {
  return writeRowLabels(issueNumber, { mySession, extraLabels: [] }, dependencies);
}
