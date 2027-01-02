import type { ChangeRef, CheckProgress, CiRun, CodeHostEvent, CodeHostEventKind, PullFeedback, PullQueue, RunArtifact } from "../../contracts/code-host.ts";
import type { QueueFailure, StackMergeFacts, StackMergeRequest } from "../../contracts/code-host/merge-queue.types.ts";
import type { ClosedCommit, MergedFindings } from "../../contracts/code-host/pull-reads.types.ts";
import type { UpdateBranchResult } from "../../contracts/code-host/pull-writes.types.ts";
import type { HostRepository, RepositoryOwner } from "../../contracts/code-host/repository-picking.types.ts";
import type { Reply, ReviewClaimEntry, ReviewState } from "../../contracts/code-host/review.types.ts";
import type { PullRecord } from "../../contracts/code-host-pull-record.types.ts";
import type { ReviewedPull } from "../../contracts/code-host-review-view.types.ts";

/** A pull request as the fake holds it. */
export type FakePull = {
  repository: string; number: number; state: "open" | "merged" | "closed"; base: string; head: string; files: string[];
  /** When and how the pull request ended (contract 4.12): what `readPullMerge` answers beside its state. A pull request given none merged or closed at no time the fake knows, and has no merge commit. */
  ended?: { mergedAt?: string; mergeCommit?: string; closedAt?: string };
  /** What the pull request found, once it has merged (A11-167). */
  findings?: MergedFindings;
  /** What the pull request still holds that is not on its base (contract 1.20): its branch's name, its commits and the files they change. One that is given none holds nothing: everything it held is on its base. */
  closedWork: { branch?: string; commits: readonly ClosedCommit[]; files: readonly string[]; filesComplete?: boolean } | null;
  /** More of the pull request as `readPullRecord` answers it (contract 4.4), laid over the record the fake builds from the rest; null for a pull request the fake cannot read in full. `closedWork: null` is one whose work `readOpenWork` cannot read. */
  record: Partial<PullRecord> | null;
  /** A pull request a bot opened (contract 1.19): its title, its branch and who authored it. `openDependencyPulls` returns only those the dependency bot authored. */
  dependency?: { title: string; headRefName: string; author: string };
  /** What the merge queue did to the pull request (contract 1.21). A pull request given none is one the fake does not say anything of: `PullFeedback.queue` is then absent, which is not "no removals". */
  queue?: PullQueue;
  /**
   * The patch id of each commit's diff from the base, by commit (contract 4.3): two commits with one id are an equal patch. A pull request given none is one whose patches the fake cannot read, and `readEqualPatchApproval` answers null for it,
   * as it does for a commit the map does not name.
   */
  patchIds?: Readonly<Record<string, string>>;
  feedback: Partial<PullFeedback>; replies: readonly Reply[]; body?: string; /** More of the pull request as the gate reads it (`ReviewState.view`), such as its `reviews` with their bodies (A11-290). */ view?: SeededView; reviews: ReviewState["reviews"]; settled: boolean; unrequiredRed?: ReviewState["unrequiredRed"]; trust: ReviewState["trust"]; merge: { armed: boolean; mergeable: boolean | null };
};

export type Pulls = Map<string, FakePull>;

export type Subscriber = { filter: Readonly<{ kinds?: readonly CodeHostEventKind[]; ref?: ChangeRef }>; handler: (event: CodeHostEvent) => void };

/**
 * What the fake holds of checks and claims (contract 1.5), and what a test sets: the log behind a check's address (`logs`; an address with none is one the host cannot read), the runs `rerunFailedChecks`
 * was asked to rerun, why it refuses (`rerunRefusal`), the claim entries by `repository@head` (`claims`), the clock a claim is written at, why a claim cannot be read or written, and the claims written.
 */
export type FakeChecksAndClaims = {
  logs: Map<string, string>;
  reruns: string[][];
  /** The whole runs `rerunRuns` was asked to rerun (contract 1.28), as the addresses it was given. */
  runReruns: string[][];
  rerunRefusal: string | null;
  /** What `runsInProgress` answers (contract 4.1): whether a run of the cancelled runs' workflow has not completed at the head, or null for a read that failed. Quiet (false) until a test says otherwise. */
  runsInProgress: boolean | null;
  /** The questions `runsInProgress` was asked, as the addresses and the head it was given. */
  inProgressAsked: { detailsUrls: string[]; head: string }[];
  /** The runs `cancelRuns` was asked to cancel (contract 4.17), as the addresses it was given, and why it refuses (null: it takes them). A test says what the cancel then did to the checks. */
  cancels: string[][];
  cancelRefusal: string | null;
  /** The past durations `readUsualDurations` answers (contract 4.17), by the check's address; an address with none is one the host cannot ask about. */
  usualDurations: Map<string, readonly number[]>;
  /** What `readCheckProgress` answers (contract 5.15), by the check's address; an address with none is one the host cannot ask about. */
  checkProgress: Map<string, CheckProgress>;
  claims: Map<string, ReviewClaimEntry[]>;
  now: () => number;
  claimReadRefusal: string | null;
  claimWriteRefusal: string | null;
  claimWrites: { repository: string; head: string; description: string; environment: Readonly<Record<string, string>> }[];
};

/**
 * What the fake does when asked to update a pull request's branch (contract 1.15), and what a test sets: the answer for each pull request (`answers`, by address; one it holds and was given none for is `updated`), and each update asked
 * for, in order (`asked`). A pull request the fake does not hold is refused, as a host refuses an address that is no pull request of its own.
 */
export type FakeBranchUpdates = { answers: Map<string, UpdateBranchResult>; asked: { url: string; expectedHead: string }[] };

/**
 * What the fake does when asked to close a pull request (contract 1.23), and what a test sets: why it refuses a pull request (`refusals`, by address), and each close, in order (`closed`). A close sets the pull request's state to closed, so it reads `CLOSED`; a pull request
 * that is closed already is not an error, and its comment is not posted again. A pull request the fake does not hold rejects, as a host does for an address that is no pull request of its own.
 */
export type FakeCloses = { refusals: Map<string, string>; closed: { url: string; comment: string }[] };

/**
 * What the fake does when asked to comment on a pull request (contract 1.26), and what a test sets: why it refuses a pull request (`refusals`, by address), and each comment posted, in order (`posted`). A pull request the fake does not hold throws, as a host
 * does for an address that is no pull request of its own.
 */
export type FakeComments = { refusals: Map<string, string>; posted: { url: string; comment: string }[] };

/**
 * What the fake holds of the stack merge (contract 1.16), and what a test sets: what a pull request is said to be in a stack (`facts`, by address; a pull request the fake holds and was given none for is not in a stack, based where it is, at its head, and `merged` once it has merged),
 * why the arm bot cannot be asked (`requestRefusal`), and each pull request the arm bot was asked for, in order (`requests`).
 */
export type FakeStackMerges = { facts: Map<string, Partial<StackMergeFacts>>; requestRefusal: string | null; requests: StackMergeRequest[] };

/**
 * What the fake holds of workflow runs (contract 1.17), and what a test sets: each run by `owner/name#runId`, and its artifacts of any name under the same key (contract 4.14). A run the fake was given none for cannot be asked about, and is null. `asked` lists each run it was asked about, in order.
 */
export type FakeCiRuns = { runs: Map<string, CiRun>; artifacts: Map<string, readonly (RunArtifact & { name: string })[]>; asked: string[] };

/**
 * What the fake holds of the merge queue's reads and the hold (contract 1.21), and what a test sets: the failing run behind a removal (`failures`, by `<url>@<groupCommit>`; one it was given none for cannot be found, and is null), why a hold is refused (`holdRefusal`),
 * which pull requests carry the hold label now (`held`), each hold or lift asked for, in order (`holds`), and the reason labels each pull request carries now (`reasons`). A pull request the fake does not hold cannot be held: the call throws, as the contract says.
 */
export type FakeQueues = { failures: Map<string, QueueFailure>; holdRefusal: string | null; held: Set<string>; holds: { url: string; on: boolean }[]; reasons: Map<string, readonly string[]> };

/** What the fake's wrapper says of a role: the text carries the roles that are Apps, so a role that moves changes the text, and a test sets what the wrapper refuses and what cannot mint. */
export type FakeWrapperState = { refusal: string | null; mintFailures: Record<string, string> };

/**
 * What the fake holds of the repositories a person can pick (contract 1.14), and what a test sets: the owners (null: the host cannot be asked), the repositories of each owner by login (an owner with none seeded cannot be
 * asked about), why a clone of `fullName` fails, and the clones made, in order.
 */
export type FakeRepositories = {
  owners: readonly RepositoryOwner[] | null;
  byOwner: Map<string, readonly HostRepository[]>;
  cloneFailures: Map<string, string>;
  cloned: { fullName: string; path: string }[];
};

/** The view a test seeds: fields of {@link ReviewedPull}, each as the test states GitHub answered it, unchecked like the answer itself. */
export type SeededView = Readonly<Partial<Record<keyof ReviewedPull, unknown>>>;
