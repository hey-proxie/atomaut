// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: check, claim, or decline a tracker row by reading its labels, the record, never git history
/**
 * The command's claim, decline and report steps live in `row-claim/`; this file runs the command and makes the claim's own writes.
 * Imports are relative, never a package specifier: this file is reachable from a pre-install entry where a dist build may be missing.
 * `CLAIM_LABEL` and `STARTED_LABEL` are imported and then exported in two statements, because the local names are needed and a bare `export ... from` creates none.
 * The claim scope and the claim-record leaves live in their own files, because the tick cannot import this file.
 * The entry guard compares `fileURLToPath` values, not `.pathname`, since a pathname is percent-encoded and a path with a space would never match.
 */
import { pathToFileURL } from "node:url";
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { moveProjectStatus } from "./row-claim/claim-project-status.ts";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { REPO } from "./project/project-identity.ts";
import { readTestsFirstFlag } from "./pulls/merge-guard.ts";
import { readWithFirstWaveTogether, runBatch } from "./work-gate/reads/read-memo-and-exit.ts";
import { scopeHash } from "./claims/claim-scope.ts";
import { REPOSITORY as INSTALLED_RULE_REPOSITORY, staleRuleReason } from "./row-claim/stale-rule-guard.ts";

import { CLAIM_LABEL, STARTED_LABEL } from "./claims/claim-labels.ts";
import { SESSION_PREFIX } from "./project/project-vocabulary.ts";
import { worktreeOwner, stampWorktree } from "./worktree/worktree-owner.ts";
import { launchGate } from "./board/board-snapshot-scope.ts";
import { assertNoLeakInArgv } from "./lib/leak-patterns.ts";
import { rows } from "./plugins/rows.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { defaultRun, CODE_HOST_COMMAND, claimGh, defaultExec, WORKTREE_CAP, type ClaimOutcome, type IssueClaim, type Tracker } from "./row-claim/claim-runners-and-vocabulary.ts";
import { declineRow, fetchLabels, withLandedWrites } from "./row-claim/claim-release-and-decline.ts";
import { recordClaimRefusal } from "./row-claim/claim-refusal-and-check-logs.ts";
import { runStatus } from "./row-claim/claim-status-report.ts";
import { installLockedDependencies, undoCreatedWorktree, takenBack } from "./row-claim/claim-worktree-creation.ts";
import { readsOnce, decideClaim, standInFor, applyClaimLabels, persistentReason, preWriteChecks, postClaimRecord, postBlockedByNoteIfAny } from "./row-claim/claim-decision-and-label-writes.ts";
import { drainedNow, persistentNow, instanceNow } from "./row-claim/claim-instance-state.ts";
import { usage } from "./row-claim/claim-cli-usage.ts";
import { trackerKeyOf, ROW_CLAIM_FLAGS } from "./row-claim/claim-cli-arguments.ts";
import { runDispatchOrClaim, runDeclineOrConflict, type ClaimAsk, type ClaimOptions } from "./row-claim/claim-cli-commands.ts";
import { branchTaking, liveWorktreeCount, worktreeCapReason, worktreeTargetReason } from "./row-claim/worktree-git-readings.ts";
import { claimStatus } from "./row-claim/claim-record-reading.ts";
export { ROW_CLAIM_FLAGS, claimLineFor } from "./row-claim/claim-cli-arguments.ts";
export { trackerClaimRefusal, claimNames } from "./row-claim/claim-instance-state.ts";
export { decideClaim, labelSetForClaim, persistentReason, testsFirstClaimReason } from "./row-claim/claim-decision-and-label-writes.ts";
export { claimCloneFor, adoptFor, implicitAdoptSession, worktreeFlagsReason, predecessorGoneReading } from "./row-claim/claim-worktree-creation.ts";
export { reportB4, b4Lines, filedByLine, trackerFor } from "./row-claim/claim-status-report.ts";
export { recordClaimRefusal, recordConflict, latestCheckFor, recordCheck, CLAIM_REFUSAL_TEXTS } from "./row-claim/claim-refusal-and-check-logs.ts";
export { sessionEligibilityReason, sessionEligibility } from "./row-claim/claim-b4-eligibility.ts";
export { declineRow, recordPredecessorGone, ensureLabelsExist, fetchLabels, claimRecordComment } from "./row-claim/claim-release-and-decline.ts";
export { moveProjectStatus, NO_BOARD_DECLARED } from "./row-claim/claim-project-status.ts";
export { worktreeCleanliness, worktreeTargetReason } from "./row-claim/worktree-git-readings.ts";
export { fetchClaimComments, claimRecordFrom, claimStatus } from "./row-claim/claim-record-reading.ts";
export { claimGh, CLAIM_CALL_MS, WORKTREE_CAP } from "./row-claim/claim-runners-and-vocabulary.ts";
export type { Tracker } from "./row-claim/claim-runners-and-vocabulary.ts";

export { CLAIM_LABEL, STARTED_LABEL };

export { scopeHash };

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
async function main() {
  refuseUnknownFlags(ROW_CLAIM_FLAGS, { entry: import.meta.url, command: "node packages/agent-org/src/row-claim.ts" });
  if (launchGate("row-claim") || refusedByStaleRule()) {
    process.exitCode = 2;
    return;
  }
  runCommand(process.argv.slice(2));
}

function refusedByStaleRule(): boolean {
  const stale = staleRuleReason({ compare: (sha) => rows().compareShaWithMain({ repo: INSTALLED_RULE_REPOSITORY, sha, run: (args) => rows().ownRun(args) }) });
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
  const [mode, issueArg, ...rest] = argv;
  const issueNumber = Number(issueArg);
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
  return Number.isInteger(value) && value > 0;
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
  const claimDeps = { blockedBy, drained: drainedNow(), instance: instanceNow(mySession, issueNumber), persistent: persistentNow(mySession),
    ...(tracker ? { tracker } : {}) };
  if (branch && worktree) return claimWithWorktree(issueNumber, mySession, { branch, worktree, adopt, claimDeps, ...(clone === undefined ? {} : { clone }) });
  return claimRow(issueNumber, mySession, claimDeps);
}

/** What a claim of a row may be told; every field is optional and a test supplies what it drives. */
type ClaimRowDeps = {
  run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; branch?: string;
  worktree?: string; blockedBy?: string; drained?: readonly string[];
  instance?: { spare: boolean; rows: readonly number[]; }; adoptedBranch?: string; persistent?: boolean; tracker?: Tracker;
  testsFirst?: boolean;
};

type WriteRowDeps = ClaimRowDeps & { batch?: typeof runBatch; labelBatch?: typeof runBatch; };

/**
 * Claims a row and marks it started. A worker pulling a row with no prior dispatch goes straight from unclaimed to started; one beginning a row `dispatchRow` already marked goes from dispatched to started.
 * `branch` and `worktree` are optional, because not every claimed row changes code, and neither may exist when `started` is written.
 * `blockedBy` releases B2 only, when the claimant's own open pull request carries a qualifying comment and the row it names is open.
 * @param issueNumber the row to claim
 * @param mySession the session claiming it
 * @param deps the reads and writes it makes, all optional
 * @param deps.run the function that runs `gh` for the row's labels
 * @param deps.moveStatus moves the row's Status view
 * @param deps.branch the branch the worktree holds
 * @param deps.worktree the worktree the claim records
 * @param deps.blockedBy the raw `--blocked-by=#N` value
 * @param deps.drained the roles the drain holds back now
 * @param deps.instance what the asking session's instance holds or has held
 * @param deps.instance.spare whether the instance is a spare
 * @param deps.instance.rows the rows the instance holds or has held
 * @param deps.adoptedBranch the branch of the tree `--adopt` resumes, whose open pull request is the row's own work
 * @param deps.persistent whether the roster marks the session a persistent seat
 * @param deps.tracker the tracker the row lives in
 * @param deps.testsFirst whether the project requires tests to be written first
 *
 * It also writes `started`, so a row pulled with no prior dispatch goes straight from unclaimed to started, and a dispatched row goes to started without a second race window.
 */
export function claimRow(issueNumber: number, mySession: string, deps: ClaimRowDeps = {}): ClaimOutcome {
  return writeRowLabels(issueNumber, { mySession, extraLabels: [STARTED_LABEL] }, deps);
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
 * @param deps the reads and writes it makes, all optional
 * @param deps.run the function that runs `gh`
 * @param deps.moveStatus moves the row's Status view
 * @param deps.branch the branch the worktree holds
 * @param deps.worktree the worktree the claim records
 * @param deps.blockedBy the raw `--blocked-by=#N` value
 * @param deps.drained the roles the drain holds back now
 * @param deps.instance what the asking session's instance holds or has held
 * @param deps.instance.spare whether the instance is a spare
 * @param deps.instance.rows the rows the instance holds or has held
 * @param deps.adoptedBranch the branch of the tree `--adopt` resumes
 * @param deps.persistent whether the roster marks the session a persistent seat
 * @param deps.batch answers the pre-write reads together
 * @param deps.labelBatch asks the label creates together, before the claiming write
 * @param deps.tracker the tracker the row lives in
 * @param deps.testsFirst whether the project requires tests to be written first
 */
function writeRowLabels(issueNumber: number, { mySession, extraLabels }: { mySession: string; extraLabels: string[]; }, deps: WriteRowDeps = {}): ClaimOutcome {
  const settings = withClaimDefaults(deps);
  const repo = settings.tracker?.repo ?? REPO;
  const gate = claimGate({ issueNumber, mySession, persistent: settings.persistent, repo });
  if ("refusal" in gate) return gate.refusal;

  const { drained, instance, adoptedBranch, blockedBy, testsFirst } = settings;
  const facts = { issueNumber, mySession, before: gate.before, drained, instance, adoptedBranch, blockedBy, repo, testsFirst };
  const checked = readWithFirstWaveTogether((together) => preWriteChecks(facts, readsOnce(leakGuarded(together))), { run: claimGh, batch: settings.batch });
  if (checked.refusal) return checked.refusal;
  return labelAndComplete(issueNumber, { ...settings, ...checked, mySession, extraLabels, repo });
}

function withClaimDefaults({ run = defaultRun, moveStatus = moveProjectStatus, branch, worktree, blockedBy, drained = [],
  instance = { spare: false, rows: [] }, adoptedBranch, persistent = false,
  batch = defaultBatchFor(run),
  labelBatch = defaultBatchFor(run), tracker, testsFirst = readTestsFirstFlag() }: WriteRowDeps) {
  return { moveStatus, branch, worktree, blockedBy, drained, instance, adoptedBranch, persistent, batch, labelBatch, tracker, testsFirst };
}

function leakGuarded(run: RowsRun): RowsRun {
  return (args) => {
    assertNoLeakInArgv(CODE_HOST_COMMAND, args);
    return run(args);
  };
}

/** What the writes of a claim that passed its checks are made from. */
type ClaimWrites = {
  moveStatus: typeof moveProjectStatus; mySession: string; extraLabels: string[]; labelBatch?: typeof runBatch; repo: string;
  blockedByNote: Parameters<typeof postBlockedByNoteIfAny>[1]; branch?: string; worktree?: string; scope?: string | null; tracker?: Tracker;
};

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

function claimGate({ issueNumber, mySession, persistent, repo }: { issueNumber: number; mySession: string; persistent: boolean; repo: string; }): { refusal: { claimed: false; reason: string; }; } | { before: IssueClaim; } {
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
function completeClaim(issueNumber: number, writes: ClaimWrites & { sessionLabel: string; landed: string[]; }): ClaimOutcome {
  const repo = writes.tracker?.repo ?? REPO;
  const raced = backOffFromRace(issueNumber, writes, repo);
  if (raced !== null) return raced;
  recordClaimOnRow(issueNumber, writes, repo);
  return moveRowToInProgress(issueNumber, writes);
}

function backOffFromRace(issueNumber: number, { mySession, sessionLabel, extraLabels, landed }: ClaimWrites & { sessionLabel: string; landed: string[]; }, repo: string): ClaimOutcome | null {
  const after = fetchLabels(issueNumber, { repo });
  const otherSessions = claimStatus(after.labels).sessions.filter((s) => s !== mySession);
  if (otherSessions.length === 0) return null;
  rows().editRowLabels({ repo, number: issueNumber, remove: [sessionLabel, ...extraLabels], add: [], run: claimGh });
  landed.push(`backed off: removed labels ${[sessionLabel, ...extraLabels].join(", ")}`);
  return { claimed: false, reason: `lost a race to ${otherSessions.join(", ")} -- backed off` };
}

function recordClaimOnRow(issueNumber: number, { mySession, blockedByNote, branch, worktree, scope, landed }: ClaimWrites & { landed: string[]; }, repo: string) {
  postBlockedByNoteIfAny(issueNumber, blockedByNote, repo);
  if (blockedByNote) landed.push("posted the exception note (--blocked-by, or the chairman row's B4 yield)");
  postClaimRecord(issueNumber, { session: mySession, branch, worktree, scope }, repo);
  landed.push(`posted the claim record (branch ${branch ?? "none"}, worktree ${worktree ?? "none"})`);
}

function moveRowToInProgress(issueNumber: number, { moveStatus, tracker }: ClaimWrites): ClaimOutcome {
  const statusResult = moveStatus(issueNumber, "In progress", tracker ? { tracker } : {});
  if (statusResult.moved) return { claimed: true, statusMoved: true };
  return { claimed: true, statusMoved: false, notOnBoard: statusResult.notOnBoard, statusReason: statusResult.reason };
}

/**
 * Claims a row and creates its worktree: refuses if the path or branch exists, or if origin already holds a branch for this row; fetches; adds the worktree on a new branch from `origin/main`, or on the row's own existing branch when adopting it; stamps it; then claims.
 * A claim that is refused or loses its race removes what it created and keeps an adopted branch; a claim that would create a tree is refused at the worktree cap before any write.
 * `clone` is the checkout of the repository a row of another tracker's work is in, and every git call runs in it, since the working directory would otherwise decide which repository's `origin/main` the tree is made from.
 * For a claim given a tracker, a claim that throws after the tree was made is undone in the same call; the first tracker's claim leaves that for `decline`, as it always did.
 * The claim is given `ranIn`, not the `-C` wrapper, because it speaks `gh` alone and only the real run gets the real batch. The claim stands first, so an install that fails is a line in the report, never a reason to take the row back.
 * @param issueNumber the row
 * @param mySession the session claiming it
 * @param options the claim's options
 * @param options.branch the branch the worktree is created on
 * @param options.worktree the path of the worktree
 * @param options.adopt the session whose existing tree is claimed in place
 * @param options.run the function that runs commands
 * @param options.exists whether a path exists
 * @param options.owner the session that owns a worktree, when one is stamped
 * @param options.stamp stamps a worktree with its owning session
 * @param options.claim the claim to make once the tree exists
 * @param options.claimDeps the claim's own inputs
 * @param options.clone the checkout the row's git calls run in
 * @param options.release the decline that undoes a failed claim
 * @param options.exec runs `pnpm install` in the tree, which `run` cannot say since it names no directory
 */
export function claimWithWorktree(issueNumber: number, mySession: string, options: WorktreeClaimOptions): ClaimOutcome {
  const settings = withWorktreeDefaults(options);
  const { branch, worktree, adopt, clone, ranIn, exists, owner } = settings;
  const run = runInClone(ranIn, clone);
  const tree = clone === undefined ? worktree : resolve(clone, worktree);
  const refusal = worktreeTargetReason({ branch, worktree: tree, issueNumber, adopt, mySession }, { run, exists, owner });
  if (refusal) return { claimed: false, reason: refusal };
  if (adopt !== undefined) return adoptWorktree(issueNumber, mySession, { ...settings, worktree: tree, adopt });
  const live = liveWorktreeCount(run);
  if (live >= WORKTREE_CAP) return { claimed: false, reason: worktreeCapReason(live) };
  return createWorktreeAndClaim(issueNumber, mySession, { ...settings, worktree: tree, run });
}

type WorktreeClaimOptions = {
  branch: string; worktree: string; adopt?: string; run?: typeof defaultRun; exists?: (path: string) => boolean;
  owner?: (worktree: string) => string | null; stamp?: (worktree: string, session: string) => void;
  claim?: typeof claimRow; claimDeps?: Parameters<typeof claimRow>[2]; clone?: string; release?: typeof declineRow;
  exec?: typeof defaultExec;
};

type WorktreeClaim = ReturnType<typeof withWorktreeDefaults>;

function withWorktreeDefaults({ branch, worktree, adopt, run: ranIn = defaultRun, exists = existsSync,
  owner = worktreeOwner, stamp = stampWorktree, claim = claimRow, claimDeps = {}, clone, release = declineRow, exec = defaultExec }: WorktreeClaimOptions) {
  return { branch, worktree, adopt, ranIn, exists, owner, stamp, claim, claimDeps, clone, release, exec };
}

function runInClone(ranIn: typeof defaultRun, clone: string | undefined): typeof defaultRun {
  return clone === undefined ? ranIn : (cmd, args) => ranIn(cmd, cmd === "git" ? ["-C", clone, ...args] : args);
}

type NewTreeClaim = WorktreeClaim & { run: typeof defaultRun; landed: string[]; };

function createWorktreeAndClaim(issueNumber: number, mySession: string, settings: WorktreeClaim & { run: typeof defaultRun; }): ClaimOutcome {
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => claimInNewTree(issueNumber, mySession, { ...settings, landed }));
}

function claimInNewTree(issueNumber: number, mySession: string, settings: NewTreeClaim): ClaimOutcome {
  const { branch, worktree, run, exists, stamp, exec, landed } = settings;
  const taken = addWorktree(issueNumber, settings);
  stamp(worktree, mySession);
  landed.push(`stamped ${worktree} as ${mySession}'s`);
  const keepBranch = taken.how === "adopted";
  const result = claimOrTakeBack(issueNumber, mySession, { ...settings, keepBranch });
  if (!result.claimed) return { claimed: false, reason: `${result.reason} -- and ${undoCreatedWorktree({ branch, worktree, keepBranch }, run)}` };
  const install = installLockedDependencies(worktree, { exec, exists });
  const made = taken.how === "replaced" ? { ...result, replacedTip: taken.tip } : result;
  return withInstallNote(made, install);
}

function withInstallNote<T extends ClaimOutcome>(made: T, install: string | null): T {
  return install === null ? made : { ...made, install };
}

function addWorktree(issueNumber: number, { branch, worktree, run, landed }: NewTreeClaim): ReturnType<typeof branchTaking> {
  run("git", ["fetch", "--quiet", "origin"]);
  const taken = branchTaking(branch, issueNumber, run);
  const adopted = taken.how === "adopted";
  run("git", adopted ? ["worktree", "add", worktree, branch] : ["worktree", "add", taken.how === "replaced" ? "-B" : "-b", branch, worktree, "origin/main"]);
  landed.push(adopted
    ? `created worktree ${worktree} on the row's own existing branch ${branch}, adopted with its commits`
    : `created worktree ${worktree} on ${taken.how === "replaced" ? "recreated" : "new"} branch ${branch} from origin/main`);
  return taken;
}

function claimOrTakeBack(issueNumber: number, mySession: string, { branch, worktree, ranIn, run, claim, claimDeps, release, landed, keepBranch }: NewTreeClaim & { keepBranch: boolean; }): ClaimOutcome {
  try {
    return claim(issueNumber, mySession, { run: ranIn, ...claimDeps, branch, worktree });
  } catch (cause) {
    if (claimDeps.tracker === undefined) throw cause;
    throw takenBack(cause, { issueNumber, mySession, branch, worktree, run, tracker: claimDeps.tracker, release, landed, keepBranch });
  }
}

/**
 * Claims a tree that already holds work: it re-stamps the tree to the claimant and claims with the branch and worktree recorded, and creates nothing.
 * A claim that loses its race leaves the tree where it found it, re-stamped back to its previous owner, because the tree holds somebody's unpushed work and `undoCreatedWorktree` would destroy it. The adopted branch's own pull request is not a competitor for the row, even when it declares `Closes: none`.
 * @param issueNumber the row's number
 * @param mySession the session taking the tree
 * @param settings the adoption's inputs
 * @param settings.branch the branch the tree is on
 * @param settings.worktree the tree being adopted
 * @param settings.adopt the session that owned the tree
 * @param settings.ranIn the function that runs commands
 * @param settings.stamp stamps a worktree with its owning session
 * @param settings.claim the claim to make
 * @param settings.claimDeps the claim's own inputs
 */
function adoptWorktree(issueNumber: number, mySession: string, settings: WorktreeClaim & { adopt: string; }): ClaimOutcome {
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => claimAdoptedTree(issueNumber, mySession, { ...settings, landed }));
}

function claimAdoptedTree(issueNumber: number, mySession: string, { branch, worktree, adopt, ranIn, stamp, claim, claimDeps, landed }: WorktreeClaim & { adopt: string; landed: string[]; }): ClaimOutcome {
  stamp(worktree, mySession);
  landed.push(`re-stamped ${worktree} from ${adopt} to ${mySession}`);
  const result = claim(issueNumber, mySession, { run: ranIn, ...claimDeps, branch, worktree, adoptedBranch: branch });
  if (result.claimed) return result;
  stamp(worktree, adopt);
  return { claimed: false, reason: `${result.reason} -- the adopted worktree ${worktree} was left in place, with its work, and re-stamped \`${adopt}\`` };
}

/**
 * Marks a row taken the moment it is handed to a session, so a second dispatch in the same window sees it on the board rather than reading it unclaimed. It writes `in-progress` and the session label only: `started` is not set, so `check` can report "dispatched but not started".
 * @param issueNumber the row
 * @param mySession the session the row is handed to
 * @param deps the reads and writes it makes, all optional
 * @param deps.run the function that runs commands
 * @param deps.moveStatus moves the row's Status view
 * @param deps.tracker the tracker the row lives in
 */
export function dispatchRow(issueNumber: number, mySession: string, deps: { run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; tracker?: Tracker; } = {}) {
  return writeRowLabels(issueNumber, { mySession, extraLabels: [] }, deps);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
