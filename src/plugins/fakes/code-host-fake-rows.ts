/**
 * Split out of `src/plugins/fakes/code-host.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: FAKE_DOOR, FakeBranchUpdates, FakeChecksAndClaims, FakeCloses, FakeComments, FakePull, FakeQueues, FakeRepositories, FakeStackMerges, carriedBy, checksAndClaimsOf, defaultBranchKept, holdsSomething, makeCheckout, mergeFlowsOf, noteRetarget, repositoryNamesOf, verdictAtHead. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { attempt } from "../../lib/attempt.ts";
import type { PullRecord } from "../contracts/code-host-pull-record.ts";
import type { EqualPatchApproval } from "../contracts/equal-patch.ts";
import {
  type ClosedCommit, type CodeHost, type HostRepository, type MergeFlow, type MergedFindings,
  type RepositoryOwner, type PullFeedback, type PullQueue, type QueueFailure, type Reply,
  type RetargetRequest, type ReviewClaimEntry, type ReviewState, type StackMergeFacts,
  type StackMergeRequest, type UpdateBranchResult, type VerdictDoor,
} from "../contracts/code-host.ts";

/** A pull request as the fake holds it. */
export type FakePull = {
  repository: string; number: number; state: "open" | "merged" | "closed"; base: string; head: string; files: string[];
  /** When and how the pull request ended (contract 4.12): what `readPullMerge` answers beside its state. A pull request given none merged or closed at no time the fake knows, and has no merge commit. */
  ended?: { mergedAt?: string; mergeCommit?: string; closedAt?: string };
  /** What the pull request found, once it has merged (A11-167). */
  findings?: MergedFindings;
  /** What the pull request still holds that is not on its base (contract 1.20): its branch's name, its commits and the files they change. One that is given none holds nothing: everything it held is on its base. */
  closedWork?: { branch?: string; commits: readonly ClosedCommit[]; files: readonly string[]; filesComplete?: boolean } | null;
  /** More of the pull request as `readPullRecord` answers it (contract 4.4), laid over the record the fake builds from the rest; null for a pull request the fake cannot read in full. `closedWork: null` is one whose work `readOpenWork` cannot read. */
  record?: Partial<PullRecord> | null;
  /** A pull request a bot opened (contract 1.19): its title, its branch and who authored it. `openDependencyPulls` returns only those the dependency bot authored. */
  dependency?: { title: string; headRefName: string; author: string };
  /** What the merge queue did to the pull request (contract 1.21). A pull request given none is one the fake does not say anything of: `PullFeedback.queue` is then absent, which is not "no removals". */
  queue?: PullQueue;
  /**
   * The patch id of each commit's diff from the base, by commit (contract 4.3): two commits with one id are an equal patch. A pull request given none is one whose patches the fake cannot read, and `readEqualPatchApproval` answers null for it,
   * as it does for a commit the map does not name.
   */
  patchIds?: Readonly<Record<string, string>>;
  feedback: Partial<PullFeedback>; replies: readonly Reply[]; body?: string; /** More of the pull request as the gate reads it (`ReviewState.view`), such as its `reviews` with their bodies (A11-290). */ view?: Readonly<Record<string, any>>; reviews: ReviewState["reviews"]; settled: boolean; unrequiredRed?: ReviewState["unrequiredRed"]; trust: ReviewState["trust"]; merge: { armed: boolean; mergeable: boolean | null };
};

/** The fake's verdict door and its installer: files that post nothing, beside this one. */
export const FAKE_DOOR: VerdictDoor = {
  source: fileURLToPath(new URL("./verdict-door/pr-review-verdict.sh", import.meta.url)),
  installer: fileURLToPath(new URL("./verdict-door/install-reviewer-bin.sh", import.meta.url)),
};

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
 * What the fake holds of the merge queue's reads and the hold (contract 1.21), and what a test sets: the failing run behind a removal (`failures`, by `<url>@<groupCommit>`; one it was given none for cannot be found, and is null), why a hold is refused (`holdRefusal`),
 * which pull requests carry the hold label now (`held`), and each hold or lift asked for, in order (`holds`). A pull request the fake does not hold cannot be held: the call throws, as the contract says.
 */
export type FakeQueues = { failures: Map<string, QueueFailure>; holdRefusal: string | null; held: Set<string>; holds: { url: string; on: boolean }[] };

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

/** Whether `path` is a directory with something in it. One that cannot be listed holds nothing: the clone makes it. */
export function holdsSomething(path: string): boolean {
  const listed = attempt(() => readdirSync(path));
  return listed.ok && listed.value.length > 0;
}

/** The fake's checkout: a directory whose `.git/config` names `fullName`'s GitHub address, which is all the scan of a folder reads. */
export function makeCheckout(fullName: string, path: string): void {
  mkdirSync(join(path, ".git"), { recursive: true });
  writeFileSync(join(path, ".git", "config"), `[remote "origin"]\n\turl = https://github.com/${fullName}.git\n`);
}

/** The default branch of `repository`, which `defaults` keeps from now on. */
export function defaultBranchKept(defaults: RetargetRequest["defaults"], repository: string): string {
  const fallback = defaults.get(repository) ?? "main";
  defaults.set(repository, fallback);
  return fallback;
}

/** Notes the `retarget` in `retargets`, and tells `log` of it. */
export function noteRetarget(retarget: { url: string; base: string }, { retargets, log }: Pick<RetargetRequest, "log"> & { retargets: { url: string; base: string }[] }): void {
  retargets.push(retarget);
  log(`retargeted ${retarget.url} to ${retarget.base}`);
}

/** What the deciding `review` of the pull request at `url` carries to the head; null when its patch `id` was not given. */
export function carriedBy(url: string, review: FakePull["reviews"][number], id: string | undefined): EqualPatchApproval | "none" | null {
  if (id === undefined) return null;
  return review.state === "APPROVED" ? { commit: review.commit, review: `${url}#review-${review.at}`, at: review.at } : "none";
}

/** The reads and writes of checks and review claims over what a test seeded. */
export function checksAndClaimsOf(state: FakeChecksAndClaims, calls: string[]): Pick<CodeHost, "readCheckLog" | "rerunFailedChecks" | "rerunRuns" | "runsInProgress" | "readReviewClaims" | "writeReviewClaim"> {
  const keyOf = (repository: string, head: string): string => `${repository}@${head}`;
  /** A rerun of the runs the addresses name: refused with `rerunRefusal` when a test set it, and recorded in `record` otherwise. */
  const rerunning = (name: string, record: string[][]) => async (detailsUrls: readonly string[]): Promise<string | null> => {
    calls.push(name);
    if (state.rerunRefusal !== null) return state.rerunRefusal;
    record.push([...detailsUrls]);
    return null;
  };
  return {
    async readCheckLog(detailsUrl) {
      calls.push(`readCheckLog ${detailsUrl}`);
      return state.logs.get(detailsUrl) ?? null;
    },
    rerunFailedChecks: rerunning("rerunFailedChecks", state.reruns),
    rerunRuns: rerunning("rerunRuns", state.runReruns),
    async runsInProgress(detailsUrls, head) {
      calls.push("runsInProgress");
      state.inProgressAsked.push({ detailsUrls: [...detailsUrls], head });
      return state.runsInProgress;
    },
    async readReviewClaims(repository, head) {
      calls.push(`readReviewClaims ${repository} ${head}`);
      return state.claimReadRefusal === null ? { entries: [...(state.claims.get(keyOf(repository, head)) ?? [])] } : { unreadable: state.claimReadRefusal };
    },
    async writeReviewClaim({ repository, head, description, environment }) {
      calls.push(`writeReviewClaim ${repository} ${head}`);
      if (state.claimWriteRefusal !== null) return state.claimWriteRefusal;
      state.claimWrites.push({ repository, head, description, environment });
      const entries = state.claims.get(keyOf(repository, head)) ?? [];
      entries.push({ id: entries.length + 1, description, created: state.now() });
      state.claims.set(keyOf(repository, head), entries);
      return null;
    },
  };
}

/** The read of whether a repository has a merge flow (contract 1.25) over what a test seeded: null for a repository it was never given, as a host answers one it cannot read. */
export function mergeFlowsOf(flows: Map<string, MergeFlow>, calls: string[]): Pick<CodeHost, "readMergeFlow"> {
  return {
    async readMergeFlow(repository) {
      calls.push(`readMergeFlow ${repository}`);
      return flows.get(repository) ?? null;
    },
  };
}

/**
 * What the fake says a repository is called now (contract 4.10): the name a test seeded, and null, "could not ask", for a repository it was told no name for.
 *
 * @param names the names the test seeded, by the name asked about
 * @param calls the calls the fake records
 */
export function repositoryNamesOf(names: ReadonlyMap<string, string | null>, calls: string[]): Pick<CodeHost, "currentRepositoryName"> {
  return {
    async currentRepositoryName(repository) {
      calls.push(`currentRepositoryName ${repository}`);
      return names.get(repository) ?? null;
    },
  };
}

/** What the newest review on the pull request's head that approves or requests changes says, by anyone but `self`: the reviewer's too. */
export function verdictAtHead(pull: FakePull, self: string): "approved" | "changes-requested" | null {
  const rulings = pull.reviews.filter((review) => review.commit === pull.head && review.author !== self && (review.state === "APPROVED" || review.state === "CHANGES_REQUESTED"));
  const newest = rulings.reduce<ReviewState["reviews"][number] | null>((latest, review) => (latest === null || review.at >= latest.at ? review : latest), null);
  return newest === null ? null : newest.state === "APPROVED" ? "approved" : "changes-requested";
}
