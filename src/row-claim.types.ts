import type { defaultExec, defaultRun } from "./row-claim/claim-runners-and-vocabulary.ts";
import type { IssueClaim, Tracker } from "./row-claim/claim-runners-and-vocabulary.types.ts";
import type { postBlockedByNoteIfAny } from "./row-claim/claim-writes/claim-decision-and-label-writes.ts";
import type { moveProjectStatus } from "./row-claim/claim-writes/claim-project-status.ts";
import type { declineRow } from "./row-claim/claim-writes/claim-release-and-decline.ts";
import type { claimRow } from "./row-claim/claim-writes/label-claim.ts";
import type { runBatch } from "./work-gate/reads/read-memo-and-exit/first-wave-batch.ts";

/** The deps a claim is called with when it names the worktree it was asked to make. */
export type ClaimTreeDependencies = { worktree?: string };

/** One `gh` call a claim made: its arguments, and the repository it named. */
export type GhCall = { args: string[], repo: string | undefined };

/** The answer to one `gh` call: its output, or the failure that stopped it. */
export type GhAnswer = { stdout: string } | { failed: true, stdout: string, stderr: string, status: number | null, code?: string };

/** A piece of work whose result the caller wants. */
export type Act<T> = () => T;

/** The result of a claim, and the lines it said aloud on stderr while it ran. */
export type SaidAloud<T> = { result: T, said: string[] };

/** What a claim answers: whether it claimed the row, and when it did not, the reason it refused. */
export type ClaimAnswer = { claimed: boolean; reason?: string };

/** What a claim answers when it is only asked whether it claimed the row. */
export type ClaimedOnly = { claimed: boolean };

/** What a claim of a row may be told; every field is optional, and a test supplies what it drives. */
export type ClaimRowDependencies = {
  run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; branch?: string;
  worktree?: string; blockedBy?: string; drained?: readonly string[];
  instance?: { spare: boolean; rows: readonly number[]; }; adoptedBranch?: string; persistent?: boolean; tracker?: Tracker;
  testsFirst?: boolean;
};

/** The deps of a claim's writes: the claim's own, and the batches that answer its reads and its label creates together. */
export type WriteRowDependencies = ClaimRowDependencies & { batch?: typeof runBatch; labelBatch?: typeof runBatch; };

/** The session a claim writes its labels for, and the labels written alongside its own. */
export type ClaimLabelsRequest = { mySession: string; extraLabels: string[]; };

/** The inputs of a claim's gate, read before any write. */
export type ClaimGateRequest = { issueNumber: number; mySession: string; persistent: boolean; repo: string; };

/** A claim refused before it writes: `claimed` is false, and the reason names why. */
export type ClaimRefusal = { claimed: false; reason: string; };

/** The claim's gate: the row as it was read before the claim, or the refusal that stops the claim. */
export type ClaimGate = { refusal: ClaimRefusal; } | { before: IssueClaim; };

/** What the writes of a claim that passed its checks are made from. */
export type ClaimWrites = {
  moveStatus: typeof moveProjectStatus; mySession: string; extraLabels: string[]; labelBatch?: typeof runBatch; repo: string;
  blockedByNote: Parameters<typeof postBlockedByNoteIfAny>[1]; branch?: string; worktree?: string; scope: string | null; tracker?: Tracker;
};

/** The writes of a claim after its labels landed: the session's label, and the writes so far. */
export type CompletingClaimWrites = ClaimWrites & { sessionLabel: string; landed: string[]; };

/** The writes of a claim that records it on the row, and the writes so far. */
export type RecordingClaimWrites = ClaimWrites & { landed: string[]; };

/** The `run` a worktree's claim is made in. */
export type WorktreeClaimRun = { run: typeof defaultRun; };

/** The claim of a new worktree: its settings, the run it is made in, and the writes so far. */
export type NewTreeClaim = WorktreeClaim & WorktreeClaimRun & { landed: string[]; };

/** Whether the claim keeps its branch when it is lost. */
export type KeptBranch = { keepBranch: boolean; };

/** The deps of a dispatch: the run, the Status move, and the tracker the row is in. */
export type DispatchDependencies = { run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; tracker?: Tracker; };

/** A worktree that is adopted from the session that owned it. */
export type AdoptedTree = { adopt: string; };

/** The claim of an adopted worktree: its settings, the session that owned it, and the writes so far. */
export type AdoptedTreeClaim = WorktreeClaim & AdoptedTree & { landed: string[]; };

/** The options a claim with a worktree is made with: the branch and tree, and the seams a test replaces. */
export type WorktreeClaimOptions = {
  branch: string; worktree: string; adopt?: string; run?: typeof defaultRun; exists?: (path: string) => boolean;
  owner?: (worktree: string) => string | null; stamp?: (worktree: string, session: string) => void;
  claim?: typeof claimRow; claimDeps?: ClaimRowDependencies; clone?: string; release?: typeof declineRow;
  exec?: typeof defaultExec;
};

/** The settings a worktree claim is made from, after its defaults are filled in. */
export type WorktreeClaim = {
  branch: string; worktree: string; adopt: string | undefined; ranIn: typeof defaultRun; exists: (path: string) => boolean;
  owner: (worktree: string) => string | null; stamp: (worktree: string, session: string) => void; claim: typeof claimRow;
  claimDeps: ClaimRowDependencies; clone: string | undefined; release: typeof declineRow; exec: typeof defaultExec;
};

/** A claim's refusal read as its reason alone. */
export type ReasonRecord = { reason: string };

/** The `opts` a moveStatus call was given, as the test records it. */
export type MoveRecord = { opts: object };

/** A claim result that says whether its Status move landed. */
export type StatusMovedRecord = { statusMoved: boolean };

/** A claim result that says the project has no board for the row. */
export type NotOnBoardRecord = { notOnBoard: boolean };

/** A claim result that says why its Status move did not land. */
export type StatusReasonRecord = { statusReason: string };

/** A claim result that names the tree it was handed. */
export type SeenRecord = { seen?: string };

/** A claim result that is refused, with the refusal text. */
export type RefusalRecord = { refusal: string };

/** A step a test runs that may throw, and returns nothing. */
export type ClaimAttempt = () => void;

/** A sink for the log lines a test's run writes. */
export type LogWriter = (log: string) => void;
