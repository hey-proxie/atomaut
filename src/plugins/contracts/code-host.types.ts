import type { CodeHostPort } from "../../ticket-port/port.types.ts";
import type { GithubCallCounts } from "./call-counts.types.ts";
import type { DEPENDENCY_PULL_AUTHOR } from "./code-host.ts";
import type { BranchCiRun, CiRun, RunArtifact, WorkflowRunBrief } from "./code-host-ci-runs.types.ts";
import type { MergedPullsRepository, MergedPullsWindow } from "./code-host-merged-pulls.types.ts";
import type { CheckProgress, PullFeedback } from "./code-host-pull-feedback.types.ts";
import type { PullRecord } from "./code-host-pull-record.types.ts";
import type { CodeHostReleases } from "./code-host-releases.types.ts";
import type { RepositoryPathRead } from "./code-host-repository-path.types.ts";
import type { CodeHostRows } from "./code-host-rows.types.ts";
import type { UnqueuedRepository } from "./code-host-unqueued.types.ts";
import type { CodeHostWrapper } from "./code-host-wrapper.types.ts";
import type { EqualPatchApproval } from "./equal-patch.types.ts";
import type { ReviewCommentMatcher } from "./review-comments.types.ts";

/** An open pull request the dependency bot opened (contract 1.19). `body` is OUTSIDE INPUT: the bot copies a package's release notes into it. */
export type DependencyPull = Readonly<{ url: string; number: number; title: string; headRefName: string; headSha: string; author: typeof DEPENDENCY_PULL_AUTHOR; body: string }>;

/**
 * The checks failing on the head of a repository's default branch (contract 1.13): the branch, its head commit, and the names of the checks failing there, check runs and commit statuses both,
 * the newest of each name as the red-check decider reads it. `passing` (contract 1.15) is the positive side: the names whose newest run concluded green there, and `pending` the names whose newest run has not
 * concluded (running, queued, cancelled or stale). A check that is pending, missing or not read is in neither of `failing` and `passing`, so "not failing" is not "passing"; a name in none of the three is a check the head reports no run of.
 * Both are absent for a host of 1.14, which is read as one that names none.
 */
export type DefaultBranchRed = Readonly<{ branch: string; head: string; failing: readonly string[]; passing?: readonly string[]; pending?: readonly string[] }>;

/**
 * What {@link CodeHost.updateBranch} did (contract 1.15): the branch was brought up to date (`updated`), it conflicts with its base and was left as it was (`conflict`), it already has its base (`up-to-date`), or the host
 * refused for another reason, in its own first line (`refused`), such as a head that moved since it was read.
 */
export type UpdateBranchResult = Readonly<{ kind: "updated" }> | Readonly<{ kind: "conflict" }> | Readonly<{ kind: "up-to-date" }> | Readonly<{ kind: "refused"; reason: string }>;

/** One job of a failed `merge_group` run (contract 1.21): its name, its first failing step (null when the host names none) and the address of its page, which names the log to read as a check's does. `unstarted` (5.14, OPTIONAL): it ended before its first own step, with the host's words for why (null: none). */
export type QueueFailureJob = Readonly<{ name: string; step: string | null; detailsUrl: string; unstarted?: Readonly<{ cause: string | null }> }>;

/** The failing `merge_group` run behind one removal (contract 1.21): its id and address, and every job of it that failed or timed out. */
export type QueueFailure = Readonly<{ runId: number; runUrl: string; jobs: readonly QueueFailureJob[] }>;

/**
 * How one workflow stands on a repository's default branch (contract 4.16), by the newest run that says: a failure or a timeout of a run no pull request started, or a success of a push or a manual dispatch. A cancelled, skipped, neutral or
 * unfinished run says nothing, and a `startup_failure` is `recentWorkflowRuns`' to report. `none` is a repository with no such workflow, or no run that says. `failed` names the newest failed run and its failed `jobs`, `since` (ms) when the first
 * failed run after the last green one was created, and `streak` how many failed runs there are from it; with no green run among those read, both count from the oldest failure read.
 * A run being re-run has no conclusion, so while a re-run newer than the run that says has not concluded, and that run did not fail, the host cannot say: null.
 */
export type WorkflowStanding =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "green"; runId: number }>
  | Readonly<{ kind: "failed"; runId: number; runUrl: string; since: number; streak: number; jobs: readonly QueueFailureJob[] }>;

/**
 * Whether a repository can merge a pull request by itself (contract 1.25): `autoMerge` is whether the repository allows auto-merge, and `armWorkflow` whether its default branch (`defaultBranch`) holds the arm workflow, `.github/workflows/auto-arm.yml`, that turns it on for a pull request. A repository that
 * lacks either has no merge flow: an approved pull request in it waits for a person. Only a pull request into the default branch goes through the merge queue, so the board calls no other stuck.
 * A PRIVATE repository on a plan with no rulesets has no merge queue either (contract 1.27): its flow is the merge bot, `mergeBot` being whether its default branch holds `.github/workflows/merge-bot.yml` (A11-291).
 */
export type MergeFlow = Readonly<{ autoMerge: boolean; armWorkflow: boolean; defaultBranch: string; private: boolean; mergeBot: boolean }>;

/** One commit of a closed pull request's unique work: its full SHA and the first line of its message. */
export type ClosedCommit = Readonly<{ sha: string; subject: string }>;

/**
 * What a pull request closed without merging still held (A11-249), as the host's compare of its base with its head COMMIT reads it at the moment it is read: the commits on the head that are not on the base, oldest first, and the files they change. The compare is
 * against the head's SHA and not its branch, so the read still works when someone deleted the branch. No commits means everything the pull request held is on its base. `filesComplete` is false when the host's compare stopped at its cap of files, so `files` is then a part.
 */
export type ClosedWork = Readonly<{ number: number; url: string; base: string; branch: string; head: string; commits: readonly ClosedCommit[]; files: readonly string[]; filesComplete: boolean }>;

/** One markdown section a pull request added: the file it is in, its heading line as written (`### Scripted replay`), and the lines the pull request added under it. */
export type FindingsSection = Readonly<{ file: string; heading: string; text: string }>;

/** What a merged pull request says of itself (contract 5.8): its title, number and body, where it declares what it closes or leaves. */
export type MergedDescription = Readonly<{ title: string; number: number; body: string }>;

/** What a merged pull request found (A11-167): its description and the markdown sections it added outside `.acceptance/`, `.changeset/` and `CHANGELOG.md`. `unread` (5.8) names the markdown files whose text the host would not give. */
export type MergedFindings = MergedDescription & Readonly<{ sections: readonly FindingsSection[]; unread?: readonly string[] }>;

/** One status under the review claim's context on a head: its id (the host's order between two of the same second), its description, and when the host wrote it, in epoch milliseconds. */
export type ReviewClaimEntry = Readonly<{ id: number; description: string; created: number }>;

/** What reading a head's claim entries came to: the entries (none is an empty list), or why they could not be read, in the host's own words (`unreadable`), never an empty list for "could not ask". */
export type ReviewClaimRead = Readonly<{ entries: readonly ReviewClaimEntry[] }> | Readonly<{ unreadable: string }>;

/**
 * One claim to write on `head` of `repository`: a status with `description`, written as the reviewer role, whose environment (`reviewerEnvironment`, the account folder and token the reviewer acts
 * with) is `environment`.
 */
export type ReviewClaimWrite = Readonly<{ repository: string; head: string; description: string; environment: Readonly<Record<string, string>> }>;

/** The program a reviewer posts its verdict with, and the program that installs it where it runs: absolute paths of files the plugin ships. */
export type VerdictDoor = Readonly<{ source: string; installer: string }>;

/** A reply on a pull request: a conversation comment, a review in the commented state, or a comment in a review thread. `at` is epoch milliseconds, and `url` is where it can be read. */
export type Reply = Readonly<{ author: string; at: number; url: string; text: string }>;

/** Which replies to read: those posted after `since` (epoch milliseconds, exclusive) by an account in `authors`, named exactly. */
export type RepliesRequest = Readonly<{ since: number; authors: readonly string[] }>;

/** Whether a pull request's author is the org's own (`inside`) or not, which decides how much its reviewer trusts it (`review-trust.ts`). */
export type ReviewTrust = "inside" | "outside";

/**
 * What the pool reads of a pull request's reviewer: its head, whether the org's own, the reviews on it, whether its required checks have settled green, and
 * the pull request as the gate's verdict prompt reads it (`view`). `unrequiredRed` (contract 1.6) names the checks that failed and are not required: they did not hold the review, and the
 * reviewer is told they are red. Absent when none, or when the host does not say.
 */
export type ReviewState = Readonly<{ head: string; trust: ReviewTrust; reviews: readonly Review[]; settled: boolean; unrequiredRed?: readonly string[]; view: Readonly<Record<string, any>> }>;

/** One review of a pull request. `body` (contract 4.9, HEY-82) is its text, by which a `needs a decision` COMMENTED review is told from any other comment; a plugin of 4.8 gives none, and the board then reads no such verdict. */
export type Review = Readonly<{ author: string; state: string; commit: string; at: number; body?: string }>;

/** How a job's log is read (contract 5.10): a read the host got no answer to (any failure but an HTTP 4xx other than 429) is told to `onNoAnswer` and not logged, for a caller that asks again. Every other failure is logged. */
export type CheckLogOptions = Readonly<{ onNoAnswer?: (why: string) => void }>;

/** What a stack retarget sweep reads and moves: the open pull requests of a run, the bases it stacked on, and the default branch of each repository. */
export type RetargetRequest = Readonly<{
  urls: readonly string[];
  previous: Readonly<Record<string, string>>;
  /** The branches the run's blockers' pull requests are on: the only bases this run was stacked on, so the only ones a retarget may move. */
  stacked: ReadonlySet<string>;
  /** The default branch of each repository, read once for the sweep (by `owner/repo`). */
  defaults: Map<string, string>;
  log: (line: string) => void;
  /** OPTIONAL (contract 5.10). Told of a pull request the sweep could not read, with why, in place of the line `log` would get. */
  onUnread?: (url: string, why: string) => void;
}>;

/**
 * What the board reads of a pull request that may be in a stack (contract 1.16). `stacked` is whether GitHub puts it in one; `base` and `defaultBranch` are where it merges into and the repository's default branch, so a base that is the default branch
 * is the bottom open member; `head` is its commit. `settled` is `merged` once it has, `queued` once it is in the merge queue or has auto-merge on, and null otherwise. `refusal` is the newest refusal of the stack merge the arm bot left on the pull request, with the head it was given at and
 * GitHub's reason, or null when it left none.
 */
export type StackMergeFacts = Readonly<{
  stacked: boolean; base: string; defaultBranch: string; head: string;
  settled: "merged" | "queued" | null;
  refusal: Readonly<{ head: string; reason: string }> | null;
}>;

/**
 * One act that settled a pull request that is in a stack (contract 4.11, HEY-23): `how` is `queued` (added to the merge queue), `auto-merge` (auto-merge turned on) or `merged`, and it is the EARLIEST of the pull request's three, so a person who queued a
 * pull request the queue later merged is the settler, not the merge's own actor. `actor` is the account that did it and `bot` whether that account is a bot (`actor.type` is `Bot`); `at` is when (ms), and `url` is the pull request's page.
 */
export type StackSettle = Readonly<{ number: number; url: string; how: "queued" | "auto-merge" | "merged"; actor: string; bot: boolean; at: number }>;

/** A pull request that names a ticket's key (contract 1.18): where it is, its repository (`owner/name`), its state as the host says it, and its body, which is where a `Closes`, `Refs` or `Partial:` line says what it does for the ticket. */
export type NamingPull = Readonly<{ url: string; repo: string; state: "open" | "merged" | "closed"; body: string }>;

/**
 * When and how a pull request ended, as the host reads it (contract 4.12, HEY-171): `state` as the host says it, `mergedAt` and `closedAt` as ISO times (null while it has not merged, or closed), and `mergeCommit` the full SHA of the commit that
 * merged it (null when the host does not say).
 */
export type PullMerge = Readonly<{ state: "open" | "merged" | "closed"; mergedAt: string | null; mergeCommit: string | null; closedAt: string | null }>;

/** The pull request to hand to the arm bot (contract 1.16): its repository, `owner/name`, and its number. */
export type StackMergeRequest = Readonly<{ repo: string; number: number }>;

/** An account or organisation whose repositories a person can pick (contract 1.14). The signed-in account is `kind: "account"`. */
export type RepositoryOwner = Readonly<{ login: string; kind: "account" | "organisation" }>;

/** A repository on the code host (contract 1.14): its name, which is the clone's name in the host file, and `owner/name`. */
export type HostRepository = Readonly<{ name: string; fullName: string }>;

/** What `readRepositoryName` answers: the name, when a rate limit lets it be asked for again (ISO 8601, UTC), or null for any other "could not ask". */
export type CurrentName = string | Readonly<{ rateLimitedUntil: string }> | null;

/** What `listRepositories` answers: the repositories, when a rate limit lets them be asked for again (ISO 8601, UTC), or why they could not be listed. */
export type RepositoryListing = readonly HostRepository[] | Readonly<{ rateLimitedUntil: string }> | Readonly<{ unreadable: string }>;

/**
 * The repositories a person can pick at onboard (contract 1.14). Every operation is synchronous and acts as the person who runs onboard: their own login, with no role environment, as `repoViewArgs` and `repoCloneArgs` do, except `listRepositories`, which says whose it is.
 * A read answers `null` for "could not ask", never for "there is none".
 */
export interface CodeHostRepositories {
  /** The signed-in account first, then the organisations it belongs to, by login. Null: could not ask. */
  readOwners(): readonly RepositoryOwner[] | null;
  /**
   * The owner's repositories the account can reach, archived ones left out, by name. Null: could not ask, or a list cut off at its limit.
   * @param owner the account or organisation whose repositories are listed
   */
  readRepositories(owner: RepositoryOwner): readonly HostRepository[] | null;
  /**
   * {@link CodeHostRepositories.readRepositories} answering a promise (contract 2.2), OPTIONAL: the board's clone sweep lists the organisation's repositories with it, so the board thread's loop is not held for the second `gh repo list` takes. A host without it is
   * read through the synchronous one.
   * @param owner the account or organisation whose repositories are listed
   */
  readRepositoriesAsync?(owner: RepositoryOwner): Promise<readonly HostRepository[] | null>;
  /**
   * {@link CodeHostRepositories.readRepositories} saying why it could not list (contract 5.7), OPTIONAL: the doctor reads the organisation with it, so its row says when to ask again. It may run as another account
   * than `readRepositories` does: the one the board works as.
   * @param owner the account or organisation whose repositories are listed
   */
  listRepositories?(owner: RepositoryOwner): RepositoryListing;
  /**
   * The repository a git remote URL names on this host, or null for another host's URL. Pure: it reads nothing.
   * @param url the git remote's URL
   */
  repositoryOfRemote(url: string): HostRepository | null;
  /**
   * The command {@link CodeHostRepositories.cloneRepository} runs, as a person would type it, for onboard to show before it runs.
   * @param fullName the repository's `owner/name`
   * @param path the directory it is cloned to
   */
  cloneCommand(fullName: string, path: string): string;
  /** Clones `fullName` to `path` as the signed-in account. Answers null once cloned, else the host's own first line of why not. */
  cloneRepository(fullName: string, path: string): string | null;
}

/**
 * What a listener on one pull request is told (contract 4.18, HEY-287): the stream is `attached`, which it may say again after a break; something `changed`, its `state` (merged, closed, reopened, ready or draft) or anything else of
 * the `pull` request (a review, a push, a conflict, a check suite); or listening has `failed` and is over, with why. A change says nothing of what the pull request is now: the code host is read for that.
 */
export type PullListener = Readonly<{ attached(): void; changed(what: "state" | "pull"): void; failed(reason: string): void }>;

/**
 * A code host plugin. Every read answers `null` for "could not ask", never for "there is none": a caller that acts on `null` acts on a guess.
 */
export interface CodeHost extends CodeHostPort, CodeHostReleases {
  /** The arguments that ask the host whether the account it acts as can read `repository` (contract 1.7: onboard and the conventions install run them as the person's own login). Not row mode's: every code host has them. */
  repoViewArgs(repository: string): string[];
  /** The arguments that clone `remote` to `path` (contract 1.7; see {@link CodeHost.repoViewArgs}). */
  repoCloneArgs(remote: string, path: string): string[];
  /** The login of the account this host acts as, which is the board's workers' own, or null when it cannot be read. */
  readOwnLogin(): Promise<string | null>;
  /**
   * The feedback on the pull request at `url`, leaving out what `self` wrote and what `options.alsoIgnore` wrote, or null for "could not ask".
   * @param url the pull request's address
   * @param self the account whose own feedback is left out
   * @param options what else the read is told (contract 5.0)
   * @param options.alsoIgnore further accounts whose feedback is left out: the reviewer's, which a worker does not answer and which must never move `feedbackAt`
   * @param options.reviewComments the comments that say a review was done, which `commentReviewAtHead` answers; none given leaves that field out
   */
  readPullFeedback(url: string, self: string, options?: Readonly<{ alsoIgnore?: readonly string[]; reviewComments?: readonly ReviewCommentMatcher[] }>): Promise<PullFeedback | null>;
  /**
   * The checks failing on the head of `repository`'s default branch (contract 1.13), or null for "could not ask": a repository the host cannot read, a branch with no head, and an answer of another shape are all
   * null. Null is never "nothing is red". A host without it is read as one that names none, and no red check is called main's.
   */
  readDefaultBranchRed?(repository: string): Promise<DefaultBranchRed | null>;
  /**
   * Whether `repository` (`owner/name`) allows auto-merge and has the arm workflow on its default branch (contract 1.25), or null for "could not ask": a repository the host cannot read and an answer it cannot read are both null. Null is never "it has no merge flow".
   * A host without it is read as one that cannot be asked: the board then gives the reason it can read from the pull request alone, and doctor says the repository could not be read.
   */
  readMergeFlow?(repository: string): Promise<MergeFlow | null>;
  /**
   * Brings the branch of the pull request at `url` up to date with its base (contract 1.15), as the workers' account, provided its head is still `expectedHead`: a head that moved since the caller read it is `refused`, not raced. Never throws: a host that cannot say
   * answers `refused` with a reason, and an address that is no pull request of the host is `refused`. A host without it cannot update a branch, and the board then holds a pull request as it did before.
   */
  updateBranch?(url: string, expectedHead: string): Promise<UpdateBranchResult>;
  /**
   * Closes the pull request at `url` with `comment` posted on it (contract 1.23), as the workers' account: the board closes a member of a stack that holds nothing of its own, and never a person's pull request. REJECTS (4.0), with the host's own first line, when the pull request cannot be
   * closed, and for an address that is no pull request of the host; it answers nothing, so a caller never reads a refusal as a close. A pull request that is already closed is not an error. A host without it cannot close, and the board then says on the card that the pull request is to be closed.
   */
  closePull?(url: string, comment: string): Promise<void>;
  /**
   * Posts `comment` on the pull request at `url` as the workers' account (contract 1.26): the board records the result of a re-review the verdict door refused on the pull request itself. REJECTS (4.0), with the host's own first line, when the comment
   * cannot be posted (an address that is no pull request of the host included), so no caller reads a refusal as a post.
   */
  commentOnPull?(url: string, comment: string): Promise<void>;
  /**
   * What the pull request at `url` is, as the stack merge sees it (contract 1.16), or null for "could not ask": an address that is no pull request of the host, and a pull request the host will not say are both null. Null is never "it is not in a stack".
   * A host without it is read as one the board asks the arm bot for nothing on.
   */
  stackMergeFactsOf?(url: string): Promise<StackMergeFacts | null>;
  /**
   * Asks the arm bot to merge the pull request (contract 1.16): the board never merges itself, so this starts the arm bot's own job, which re-reads everything with its own identity and trusts nothing the request says. REJECTS (4.0), with the host's own first line, when the request is refused. It is also how the board puts a pull request back in the merge queue after a removal that was not the change's (A11-295): the job arms a plain pull request with auto-merge, and does nothing for one that is not approved or is held.
   * @param request the stack merge the arm bot is asked to make
   */
  requestStackMerge?(request: StackMergeRequest): Promise<void>;
  /**
   * The APPROVED verdict of the `reviewer` account at a commit other than `head` whose patch equals the head's (contract 4.3), read as the verdict door reads it: a review by that account that opens as a verdict, whose newest verdict at an equal patch it is, whose account's newest
   * non-COMMENTED review is not DISMISSED, compared by the patch id of the diff from the base. `"none"` when it read and no such approval stands; null for "could not ask" (a diff or a list that would not read, an empty diff), never "equal".
   * A host without it is read as one that cannot say, and the board then starts a reviewer for the head as before.
   * @param url the pull request
   */
  readEqualPatchApproval?(url: string, head: string, reviewer: string): Promise<EqualPatchApproval | "none" | null>;
  /**
   * The workflow run `runId` of `repository` (`owner/name`), or null for "could not ask": a run the host does not have, a refused read and an answer it cannot read are all null. Null is never "it has not finished". A host without it is read as one that cannot be asked
   * about a run (contract 1.17).
   */
  readCiRun?(repository: string, runId: number): Promise<CiRun | null>;
  /**
   * Every artifact named exactly `name` of run `runId` of `repository`, those of older attempts included, or null for "could not ask" (contract 4.14). An empty list is a run with no artifact of that name. A host without it is read as one that cannot be asked.
   */
  readRunArtifacts?(repository: string, runId: number, name: string): Promise<readonly RunArtifact[] | null>;
  /**
   * The workflow runs of `repository` (`owner/name`) on `branch`, newest first, each with its jobs (contract 1.22), or null for "could not ask": a repository the host cannot read, an answer it cannot read and a list cut short at the host's page limit are all
   * null. Null is never "no runs". `settled` maps a run id to the attempt whose jobs the caller holds (contract 4.13; a set of ids before). A run whose id is in `settled` and whose attempt (1 when it reports none) is not newer than the held one is answered with no jobs, so the host reads each completed run's jobs once; a run listed with a newer attempt is answered with its jobs. A host without it is read as one that cannot be asked.
   */
  readBranchCi?(repository: string, branch: string, settled: ReadonlyMap<number, number>): Promise<readonly BranchCiRun[] | null>;
  /**
   * The pull requests of `repository` (`owner/name`) that are in a stack and were settled at or after `since` (ms), each as a {@link StackSettle} (contract 4.11), or null for "could not ask": a repository the host cannot read, a refused read, an answer it cannot
   * read and a list cut short at the host's page limit are all null. Null is never "none were settled". It READS ONLY: it never writes, dispatches or merges. A host without it is read as one that cannot be asked.
   */
  readStackSettles?(repository: string, since: number): Promise<readonly StackSettle[] | null>;
  /**
   * The newest `limit` workflow runs of `repository` (`owner/name`), of every workflow and branch, newest first (contract 4.7), or null for "could not ask": a repository the host cannot read and an answer it cannot read are both null, never
   * "no runs". With `event` (contract 4.19, HEY-342), only the runs that event started. The board reads them to report a workflow whose trigger never starts, or a scheduled one that failed. A host without it is read as one that cannot be asked, and the board then reports none.
   */
  recentWorkflowRuns?(repository: string, limit: number, event?: string): Promise<readonly WorkflowRunBrief[] | null>;
  /**
   * How the workflow in file `workflow` (a name such as `release.yml`) of `repository` (`owner/name`) stands on its default branch (contract 4.16), or null for "could not ask": a repository the host cannot read, a refused read and an
   * answer it cannot read are all null, never `none`. Null too while an unsettled re-run leaves it untold ({@link WorkflowStanding}). A host without it is asked nothing, and the board then lists no failed release.
   */
  readWorkflowStanding?(repository: string, workflow: string): Promise<WorkflowStanding | null>;
  /**
   * Contract 4.8 (A11-548). The text of `fileName` in the newest unexpired workflow artifact named `artifactName` of `repository` (`owner/name`), with the time the host created that artifact (an ISO time), or null. Null is "nothing to read": the repository has no
   * unexpired artifact of that name, the artifact has no such file, or the host could not be asked or answered something unreadable. The artifact's run must be on the repository's default branch, never a pull request's or a fork's. The board reads a project's `board-reading` artifact with it. A host without it is read as one that cannot be asked.
   */
  readArtifactFile?(repository: string, artifactName: string, fileName: string): Promise<Readonly<{ text: string; createdAt: string }> | null>;
  /**
   * Contract 5.3 (HEY-388). What {@link readArtifactFile} answers of the newest artifact, of every recent one: the text of `fileName` in each of the newest unexpired workflow artifacts named `artifactName` of `repository`, up to a
   * limit of the host's own, newest first, with the time each was created. An empty list is "nothing to read"; null is "could not ask". An artifact that cannot be downloaded, or has no such file, is left out and does not lose the
   * others. The same runs are trusted. The board reads with it where the host has it, so a reading replaced before the next read is still seen; else with `readArtifactFile`.
   */
  readArtifactFiles?(repository: string, artifactName: string, fileName: string): Promise<ReadonlyArray<Readonly<{ text: string; createdAt: string }>> | null>;
  /**
   * Every pull request of `repositories` (`owner/name`) whose title or body names `key`, in any state, or null for "could not ask": a repository the host cannot read, an answer it cannot read, and a list cut short at the host's limit are all null.
   * Null is never "none names it". The host answers what it finds and judges nothing: a pull request that only mentions the key in passing is listed too, and the caller decides which of them are the ticket's. A host without it is read as one that
   * cannot be asked (contract 1.18).
   */
  pullsNaming?(key: string, repositories: readonly string[]): Promise<readonly NamingPull[] | null>;
  /**
   * The name (`owner/name`) the host now knows `repository` (`owner/name`) by, following a move or a rename, or null for "could not ask": a repository the host cannot read, a refused call and an answer it cannot read are all null, never "it has not
   * moved". The board compares it with the origin of a clone (HEY-109): an answer that differs from the origin's name is a repository that has been transferred, and the board holds its queued runs, since a push to the old name is refused. A host
   * without it is read as one that cannot be asked, and the board then notices no transfer (contract 4.10).
   */
  currentRepositoryName?(repository: string): Promise<string | null>;
  /**
   * {@link CodeHost.currentRepositoryName} saying when a rate limit stopped it (contract 5.7), OPTIONAL: the doctor reads a name with it, so its row says when to ask again. It may run as another account than
   * `currentRepositoryName` does: the one the board works as.
   * @param repository the `owner/name` asked about
   */
  readRepositoryName?(repository: string): Promise<CurrentName>;
  /**
   * Whether the board's workers can push to `repository` (`owner/name`, as {@link currentRepositoryName} answers it), asked `from` a checkout on this host (`from.checkout`), whose `origin` says the form of the address: true, false for a refusal that
   * was positive, or null for "could not ask". Null is never "no". It creates nothing. The board holds a repository answered false (HEY-392). A host without it is read as one that cannot be asked (contract 5.4).
   */
  canPushTo?(repository: string, from: Readonly<{ checkout: string; origin: string }>): Promise<boolean | null>;
  /**
   * The open pull requests of `repository` (`owner/name`) that the dependency bot ({@link DEPENDENCY_PULL_AUTHOR}) opened, or null for "could not ask": a repository the host cannot read, an answer it cannot read and a list cut short at the host's limit are
   * all null. Null is never "there are none". The host filters by AUTHOR, never by title (and without a search-backed flag such as `gh pr list --author`, whose allowance is small): this is the trust boundary of the board's dependency tickets. A host without it is read as one that cannot be asked (contract 1.19).
   */
  openDependencyPulls?(repository: string): Promise<readonly DependencyPull[] | null>;
  /**
   * The failing `merge_group` run behind the removal from the merge group at commit `groupCommit` of the pull request at `url` (contract 1.21), or null for "could not ask": an address that is no pull request of the host, no run for that commit and a refused read are all null. Null is never "no job failed".
   * A host without it is read as one that cannot be asked, and the board then names the removal without the run's errors.
   */
  readQueueFailure?(url: string, groupCommit: string): Promise<QueueFailure | null>;
  /**
   * Puts the `hold:board` label on the pull request at `url` (`isOn`), or takes it off (contract 1.21), and answers whether the label is now as asked. REJECTS (4.0), with the host's own first line, when it could not ask or was refused. Taking off a label that is not there is done. A host without it cannot hold a pull request
   * from the arm bot, and the board then names the removals alone.
   */
  holdFromQueue?(url: string, isOn: boolean): Promise<boolean>;
  /**
   * The pull request's state as the reviewer sees it, or null when the host does not say. REJECTS with the reviewer's refusal when its gate does not load. A host may answer from a read of the repository made a few seconds ago (the GitHub plugin's ten); `fresh: true`
   * asks for a read made now, as a caller does that is about to act on there being no review at a head (a reviewer that ended without a verdict is not asked to post it again over a review the host had not read yet).
   * @param url the pull request
   * @param options `fresh: true` asks for a read made now
   */
  readReviewState(url: string, options?: Readonly<{ fresh?: boolean }>): Promise<ReviewState | null>;
  /**
   * The replies on the pull request at `url` that `request` names, oldest first, or null for "could not ask". A reply with no text is left out, and so is one by an account `request`
   * does not name: its text goes into a reviewer's prompt, so the host never returns a stranger's. Null is never "no replies".
   */
  readReplies(url: string, request: RepliesRequest): Promise<readonly Reply[] | null>;
  /**
   * OPTIONAL (contract 2.0). The state {@link CodeHost.readReviewState} last answered for the pull request, if that was within a minute, or null: no read is made, so it answers at once. The reviewer plugin starts a reviewer for a head the
   * sweep has just read, and its start cannot wait for a promise. A host without it is read as one that has nothing to peek at, and the reviewer then refuses the start as for a pull request that could not be read.
   * @param url the pull request
   */
  peekReviewState?(url: string): ReviewState | null;
  /**
   * The pull request's state, `OPEN`, `MERGED` or `CLOSED`, or null when the host does not say.
   * @param url the pull request
   */
  readPullState(url: string): Promise<string | null>;
  /**
   * OPTIONAL (contract 4.12, HEY-171). How the pull request at `url` ended: its state, the time it merged or closed and the commit that merged it, as a {@link PullMerge}, or null for "could not ask": an address that is no pull request of the host, a refused read and an
   * answer it cannot read are all null, never "it is open". It is a light read of the one pull request, not the full record. A host without it is read as one that can say only `readPullState`, and the board then records a merge with no commit and no time.
   */
  readPullMerge?(url: string): Promise<PullMerge | null>;
  /**
   * The URLs of a repository's open pull requests, or null for "could not ask" (a list at its limit is also null).
   * @param repository the repository, as `owner/name`
   */
  openPullUrlsOf(repository: string): Promise<string[] | null>;
  /**
   * The note each open pull request of the sweep needs, by URL, after the retargets that are due are made: a merged base is moved to the default branch, a base whose
   * branch is gone with nothing merged from it is moved too (A11-501), and a retarget that fails is said. A pull request that cannot be read keeps the note it had, and its head is never touched.
   * @param sweep the retargets the sweep makes due
   */
  sweepRetargets(sweep: RetargetRequest): Promise<Record<string, string>>;
  /**
   * What the merged pull request at `url` found (contract 1.4), or null for "could not ask": a pull request that has not merged is null too, since its findings are not final. Null is never "it
   * found nothing". A host without it passes no findings on.
   */
  readMergedFindings?(url: string): Promise<MergedFindings | null>;
  /** The title, number and body of the merged pull request at `url` (contract 5.8), or null as `readMergedFindings` answers it. It needs no diff. A host without it is asked `readMergedFindings`. */
  readMergedDescription?(url: string): Promise<MergedDescription | null>;
  /**
   * What the pull request at `url` still held when it closed (contract 1.20), or null for "could not ask": a pull request that is open or merged, an address that is no pull request of the host, a refused read, an answer it cannot read and a compare cut short
   * of its commits are all null. Null is never "it held nothing": a pull request whose commits are all on its base answers a {@link ClosedWork} with no commits. A host without it is read as one that cannot be asked.
   */
  readClosedWork?(url: string): Promise<ClosedWork | null>;
  /**
   * The pull request at `url` read in full (contract 4.4): its body, reviews, inline comments, checks, merge state, changed files and the open pull requests of its repository that change the same files, or null for "could not ask": an address that is no pull request of the host,
   * a refused read and an answer it cannot read are all null. Null is never "it has none of these". A host without it is read as one that cannot be asked.
   */
  readPullRecord?(url: string): Promise<PullRecord | null>;
  /**
   * Contract 5.6 (HEY-396): the head of the pull request at `url` that the merge group at `groupCommit` was built from, which may be older than its head now. Null for "could not ask", and for a group commit that does not say
   * (a squashed or rebased group has one parent).
   */
  readQueuedHead?(url: string, groupCommit: string): Promise<string | null>;
  /**
   * Contract 5.6 (HEY-396): the open pull requests of each of `repositories` that are approved, not in the merge queue, and either not armed or with no check run on their head, each repository answered on its own, in one call to the host whatever their number.
   * Null for "could not ask" at all; a repository that could not be read says so with `pulls: null`, never an empty list.
   */
  readApprovedUnqueued?(repositories: readonly string[]): Promise<readonly UnqueuedRepository[] | null>;
  /**
   * Contract 5.9 (HEY-440): the pull requests of each of `repositories` merged within `window`, each with when it was opened, first reviewed, last approved and merged, and each removal from the merge queue. A repository that cannot be read, or not
   * whole, says so with `pulls: null`, never an empty list.
   */
  readMergedPulls?(repositories: readonly string[], window: MergedPullsWindow): Promise<readonly MergedPullsRepository[]>;
  /**
   * What the OPEN pull request at `url` holds that its base does not (contract 4.4), read as {@link CodeHost.readClosedWork} reads a closed one: the commits on its head that are not on its base and the files they change, as the host's compare of the base with the head COMMIT reads them. Null for "could not ask":
   * a pull request that is not open, an address that is no pull request of the host, a refused read, an answer it cannot read and a compare cut short of its commits are all null. A pull request whose commits are all on its base answers a {@link ClosedWork} with no commits. A host without it is read as one that cannot be asked.
   */
  readOpenWork?(url: string): Promise<ClosedWork | null>;
  /**
   * One path of `repository` (`owner/name`) read at `ref`, or at the host's default branch when `ref` is undefined (contract 4.5): a file's text, a directory's listing, a file named but not answered (binary, or over the contract's
   * 10 MiB), or `missing` when the host says there is no such repository, path or ref. `path` is empty for the root. Null for "could not ask": a refused read, and an answer it cannot read; null is never "there is no such path".
   * A host without it is read as one that cannot be asked.
   */
  readRepoPath?(repository: string, path: string, ref?: string): Promise<RepositoryPathRead | null>;
  /**
   * The log of the job behind a failing check, given the address its run reports (`FailingCheck.detailsUrl`), as text, or null for "could not ask": an address that names no job (a commit status
   * reports none) and a log the host would not give are both null. Null is never "the log is empty" (contract 1.5). `options` is for a caller that asks again ({@link CheckLogOptions}).
   * @param detailsUrl the address the failing check's run reports
   */
  readCheckLog(detailsUrl: string, options?: CheckLogOptions): Promise<string | null>;
  /**
   * Reruns the failed jobs of the runs the addresses name (`FailingCheck.detailsUrl`), each run once however many of its jobs are named, and answers why the host refused (its own first line), or null
   * once they are rerun. An address that names no run is left out (contract 1.5).
   * @param detailsUrls the addresses of the failing checks whose runs are rerun
   */
  rerunFailedChecks(detailsUrls: readonly string[]): Promise<string | null>;
  /**
   * Reruns the WHOLE runs the addresses name (`FailingCheck.detailsUrl`), each run once however many of its jobs are named, and answers why the host refused (its own first line), or null once they are rerun. An address that names no run is left out (contract 1.28).
   * A host without it is read as one that cannot, and the board then reruns nothing for a pull request blocked behind a cancelled run.
   * @param detailsUrls the addresses of the checks whose whole runs are rerun
   */
  rerunRuns?(detailsUrls: readonly string[]): Promise<string | null>;
  /**
   * Whether any run of the workflows the addresses name (`FailingCheck.detailsUrl`) has not completed at `head` (contract 4.1): queued, waiting or in progress, a run with no job yet included, which the check rollup cannot show. A rerun joins the workflow's concurrency group
   * and cancels a sibling run that is still running, so the board reruns only when this answers false. Null when it could not be read, or when an address names no run the host can find at the head: the board then waits for its next watch. Only runs of the same workflow
   * count; a run of another workflow at the head holds nothing. A host without it is read as one that cannot tell.
   * @param detailsUrls the addresses of the checks whose workflows are asked about
   * @param head the head commit the runs are looked for at
   */
  runsInProgress?(detailsUrls: readonly string[], head: string): Promise<boolean | null>;
  /**
   * How long the check at `detailsUrl` has taken (contract 4.17): the durations, in milliseconds, of the job of the same name in successful runs of the same workflow, or null for "could not ask". Fewer, or none, when the job has seldom run: that
   * is an answer, never null. From contract 5.15 they are those of the longest of the newest 100 successful runs, in no promised order, and the longest of them is what the board reads. It may take a call for each run read, so the board asks only about a check that is late already, and keeps the answer. A host without it is read as one that cannot tell.
   */
  readUsualDurations?(detailsUrl: string): Promise<readonly number[] | null>;
  /**
   * How far the running check at `detailsUrl` has got (contract 5.15), or null for "could not ask": an address that names no job, and a read the host would not give. Null is never "no step has finished", which is an answer with `finishedAt: null`.
   * The board asks only about a check that is over its time, and stops one it cannot ask about. A host without it is read as one that cannot tell.
   */
  readCheckProgress?(detailsUrl: string): Promise<CheckProgress | null>;
  /**
   * Cancels the runs the addresses in `detailsUrls` name (`FailingCheck.detailsUrl`), each run once however many of its jobs are named, and answers why the host refused one (its own first line, after it tried them all), or null once it took them all: the runs may still be going for a while after. An address that names no
   * run is left out (contract 4.17). A host without it is read as one that cannot, and the board then stops nothing.
   */
  cancelRuns?(detailsUrls: readonly string[]): Promise<string | null>;
  /**
   * How many calls the host has made to the place pull requests live since it started (contract 2.1): `/api/health` serves this. A host without it is read as one that counts none.
   */
  readCallCounts?(): GithubCallCounts;
  /**
   * Drops what the host holds of the repository of the pull request at `url`, so the next read of any of its pull requests is a fresh one (contract 2.1). A host reads a repository's pull requests once per sweep and shares the reading, so a read can be as old
   * as the sweep, and may remember one that merged for longer, which this forgets for the one named; a caller that writes what it read down to compare it with the pull request later (a head, a description) calls this first. A host that holds nothing back has nothing to drop, and is read as one that has it.
   */
  refreshPull?(url: string): void;
  /**
   * Listens to what happens to the pull request at `url` (contract 4.18, optional, HEY-287), telling `listener`, and returns what stops it. Events that happened before `attached`, or while the stream was detached, are not replayed.
   * It tells nothing before it has returned.
   * It tells nothing once stopped, or once it has `failed`.
   */
  listenToPull?(url: string, listener: PullListener): () => void;
  /** The claim entries on `head` of `repository`, read fresh (never from a cache another account's write would not have dropped), or why they could not be read (contract 1.5). */
  readReviewClaims(repository: string, head: string): Promise<ReviewClaimRead>;
  /**
   * Writes a claim as the reviewer role, and answers why the host refused (its own first line), or null once it is written (contract 1.5).
   * @param write the claim to write
   */
  writeReviewClaim(write: ReviewClaimWrite): Promise<string | null>;
  /** The verdict door a reviewer posts with (contract 1.5), or absent for a code host that ships none. */
  readonly verdictDoor?: VerdictDoor;
  /** The routing wrapper of an org host (contract 1.3), or absent for a code host that installs none. */
  readonly wrapper?: CodeHostWrapper;
  /** Row mode's GitHub operations (contract 1.7), or absent for a code host that serves ticket mode only. */
  readonly rows?: CodeHostRows;
  /** The accounts, organisations and repositories a person can pick at onboard, and the clone of one (contract 1.14), or absent for a code host that lists none. */
  readonly repositories?: CodeHostRepositories;
}
