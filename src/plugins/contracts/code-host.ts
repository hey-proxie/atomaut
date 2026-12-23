// @ts-check
import type { ChangeFacts, ChangeRef, CodeHostEvent, CodeHostEventKind, CodeHostPort } from "../../ticket-port/port.ts";
import type { GithubCallCounts } from "./call-counts.ts";
import type { CodeHostRows } from "./code-host-rows.ts";
import type { CommentReview, ReviewCommentMatcher } from "./review-comments.ts";
import type { EqualPatchApproval } from "./equal-patch.ts";
import type { PullRecord } from "./code-host-pull-record.ts";
import type { RepoPathRead } from "./code-host-repo-path.ts";

export type { ChangeFacts, ChangeRef, CodeHostEvent, CodeHostEventKind, CodeHostPort, CodeHostRows };

/** The account the host's dependency bot opens its pull requests as (contract 1.19): the only author {@link CodeHost.openDependencyPulls} returns. */
export const DEPENDENCY_PULL_AUTHOR = "dependabot[bot]";

/** An open pull request the dependency bot opened (contract 1.19). `body` is OUTSIDE INPUT: the bot copies a package's release notes into it. */
export type DependencyPull = Readonly<{ url: string; number: number; title: string; headRefName: string; headSha: string; author: typeof DEPENDENCY_PULL_AUTHOR; body: string }>;

/** A check failing on a pull request's head: its name and the address of the page its run reports (an Actions job's, which names the log to read), or null. */
export type FailingCheck = Readonly<{ name: string; detailsUrl: string | null }>;

/** A check in progress on a pull request's head (contract 4.17): its name, when its run started (epoch milliseconds), and the address of the page its run reports, or null. */
export type RunningCheck = Readonly<{ name: string; startedAt: number; detailsUrl: string | null }>;

/** GitHub's decision on a pull request's reviews: null is a branch that requires none. */
export type ReviewDecision = "approved" | "changes-requested" | "review-required" | null;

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

/**
 * One time the merge queue removed a pull request (contract 1.21): when (`at`, epoch milliseconds), the host's own `reason` (`failed_checks` for a failed `merge_group` run, and others such as a merge conflict or a manual removal), who removed it (`actor`, or null
 * when the host does not say) and the commit of the merge group it was removed from (`groupCommit`, or null), which is the `head_sha` of that group's `merge_group` run.
 */
export type QueueRemoval = Readonly<{ at: number; reason: string; actor: string | null; groupCommit: string | null }>;

/**
 * What the merge queue did to a pull request since its head last moved (contract 1.21): `queued` is whether it is in the queue now, and `removals` are the times the queue removed it after the newest commit or force-push the host read, oldest first. A pull request pushed to since has none.
 */
export type PullQueue = Readonly<{ queued: boolean; removals: readonly QueueRemoval[] }>;

/** One job of a failed `merge_group` run (contract 1.21): its name, its first failing step (null when the host names none) and the address of its page, which names the log to read as a check's does. */
export type QueueFailureJob = Readonly<{ name: string; step: string | null; detailsUrl: string }>;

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

/** The path of the arm workflow a repository's merge flow holds (contract 1.25), which a pull request adds when it installs the flow. */
export const ARM_WORKFLOW_PATH = ".github/workflows/auto-arm.yml";

/** The path of the merge bot a private repository's merge flow holds (contract 1.27), which a pull request adds when it installs the flow. */
export const MERGE_BOT_WORKFLOW_PATH = ".github/workflows/merge-bot.yml";

/** What the board reads of one pull request. Times are epoch milliseconds, or null when there is none. */
export type PullFeedback = Readonly<{
  state: "open" | "merged" | "closed";
  /** The newest review (commented or changes requested), conversation comment or inline comment by someone other than the board's account. */
  feedbackAt: number | null;
  /** Who left feedback, each once, the author of the newest first. */
  authors: readonly string[];
  /** The checks failing on the head commit, by name: its required ones, or every one where none is required. */
  failing: readonly string[];
  /**
   * Every check failing on the head commit, counted or not, with the address of its job's page (`detailsUrl`), or null for a check that has none, such as a commit status: where its
   * log is read (A11-154). `failing` is the ones the board answers; this also lists a job behind a required roll-up that failed.
   */
  failures: readonly FailingCheck[];
  /** When the newest of those failing checks finished. */
  failedAt: number | null;
  /** Whether it conflicts with its base: GitHub says `CONFLICTING` or `DIRTY`. `UNKNOWN` (still being computed) is not a conflict. */
  conflicting: boolean;
  /** Whether the host says the branch is behind its base and may not merge until it is brought up to date (contract 1.24): GitHub's `BEHIND`. Absent when the host does not say, which is not the same as false. */
  behind?: boolean;
  /** Whether the host says the pull request may not merge as it stands (contract 1.28): GitHub's `mergeStateStatus: BLOCKED`. Absent when the host does not say, which is not the same as false. */
  blocked?: boolean;
  /**
   * The cancelled runs of the required checks on the head commit (contract 1.28), by name and the address of the run's job page, when EVERY run of a required check there that is not green is a cancelled one: a red or a still-running required run leaves it empty, since the
   * pull request then waits on something else. Several runs of one name are all listed (a concurrency group cancels one of two runs of a head, and the check is green in the other). Empty when none; absent when the host does not say, which is not the same as empty.
   */
  cancelledRequired?: readonly FailingCheck[];
  /** Whether auto-merge is on for the pull request (contract 1.25): GitHub's `autoMergeRequest` is set. Absent when the host does not say, which is not the same as false. */
  armed?: boolean;
  /** Whether GitHub says it merges cleanly: `MERGEABLE`. `UNKNOWN` (still being computed) is not mergeable, as it is not a conflict either. */
  mergeable: boolean;
  /** The commit its branch is at, or null when GitHub does not say. */
  head: string | null;
  /** Whether the newest approving or changes-requesting review on the head commit, by someone other than the board's account, approves. */
  approvedAtHead: boolean;
  /** The branch it merges into, or null when GitHub does not say. */
  base: string | null;
  /**
   * GitHub's own review decision on the pull request (contract 1.13): `approved`, `changes-requested`, `review-required`, or null when its branch requires no review. Absent when the host does not say, which is
   * not the same as null.
   */
  reviewDecision?: ReviewDecision;
  /**
   * What the newest review on the head commit that approves or requests changes says (contract 1.13), by every account but `self`, the reviewer's included (`approvedAtHead` leaves the accounts in `alsoIgnore` out):
   * `approved`, `changes-requested`, or null when no review takes a side on the head. Absent when the host does not say.
   */
  verdictAtHead?: "approved" | "changes-requested" | null;
  /**
   * The newest conversation comment by an account one of the `reviewComments` given to {@link CodeHost.readPullFeedback} names, whose body starts with its text once trimmed, posted or last edited after the head arrived (contract 4.2), or null when there
   * is none. Absent when the host does not say: no matchers were given, or it cannot tell when the head arrived. IT IS NEVER AN APPROVAL: what it names is shown, and nothing decides on it.
   */
  commentReviewAtHead?: CommentReview | null;
  /** The required checks on the head commit that have not concluded, by name (contract 1.13). Empty when every required check has; absent when the host does not say. */
  pendingRequired?: readonly string[];
  /**
   * The checks in progress on the head commit that hold the pull request (contract 4.17): the required ones, and the other jobs of a run that holds a required one, since a roll-up has no run of its own until the jobs before it end. Every check in progress when a required
   * check has no run on the head yet, or none is required. A queued check has not started and is not listed. Empty when none runs; absent when the host does not say.
   */
  running?: readonly RunningCheck[];
  /** The checks on the head commit that ended cancelled, required or not, each with the address of its job (contract 4.17). A check that several workflow runs hold is listed for each run in which its newest attempt was cancelled, whatever the other runs came to. Empty when none; absent when the host does not say. */
  cancelled?: readonly FailingCheck[];
  /** The pull request's body (contract 1.13), where a `Blocked-by:` line names the ticket that owns what it is waiting on. Absent when the host does not say. */
  body?: string;
  /** What the merge queue did to it since its head last moved (contract 1.21). Absent when the host does not say, which is not the same as no removals. */
  queue?: PullQueue;
  /** The files it changes, by path within its repository. */
  files: readonly string[];
  /** Whether `files` is all of them. Read a page of 100 at a time, up to {@link MAX_FILE_PAGES}: a list cut off there is not complete. */
  filesComplete: boolean;
}>;

/** One commit of a closed pull request's unique work: its full SHA and the first line of its message. */
export type ClosedCommit = Readonly<{ sha: string; subject: string }>;

/**
 * What a pull request closed without merging still held (A11-249), as the host's compare of its base with its head COMMIT reads it at the moment it is read: the commits on the head that are not on the base, oldest first, and the files they change. The compare is
 * against the head's SHA and not its branch, so the read still works when someone deleted the branch. No commits means everything the pull request held is on its base. `filesComplete` is false when the host's compare stopped at its cap of files, so `files` is then a part.
 */
export type ClosedWork = Readonly<{ number: number; url: string; base: string; branch: string; head: string; commits: readonly ClosedCommit[]; files: readonly string[]; filesComplete: boolean }>;

/** One markdown section a pull request added: the file it is in, its heading line as written (`### Scripted replay`), and the lines the pull request added under it. */
export type FindingsSection = Readonly<{ file: string; heading: string; text: string }>;

/** What a merged pull request found (A11-167): its title and number, its body, and the markdown sections it added outside `.acceptance/`, `.changeset/` and `CHANGELOG.md`. */
export type MergedFindings = Readonly<{ title: string; number: number; body: string; sections: readonly FindingsSection[] }>;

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

/** What a stack retarget sweep reads and moves: the open pull requests of a run, the bases it stacked on, and the default branch of each repository. */
export type RetargetRequest = Readonly<{
  urls: readonly string[];
  previous: Readonly<Record<string, string>>;
  /** The branches the run's blockers' pull requests are on: the only bases this run was stacked on, so the only ones a retarget may move. */
  stacked: ReadonlySet<string>;
  /** The default branch of each repository, read once for the sweep (by `owner/repo`). */
  defaults: Map<string, string>;
  log: (line: string) => void;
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

/**
 * A workflow run as the code host says it is (contract 1.17). `status` is where it is, and `conclusion` is how it ended, which is null until it has; GitHub's own words are kept (`success`, `failure`, `cancelled`, `skipped`, `neutral`, ...), because what
 * counts as a pass is the caller's. `url` is the run's page and `name` the workflow's. `jobs` counts the jobs that have completed of all the run lists, or is null when the run lists none yet.
 */
export type CiRun = Readonly<{
  status: "queued" | "in_progress" | "completed"; conclusion: string | null; url: string; name: string; jobs: Readonly<{ done: number; total: number }> | null;
  /** The latest attempt's number and when it started (ISO time, null when the host does not say), and each job of it (contract 4.14). */
  attempt?: number; startedAt?: string | null; jobList?: readonly CiJob[];
}>;

/** One job of a run's latest attempt (contract 4.14). `waiting` is a job held by something other than a want of a runner (an approval, a concurrency group). `queuedAt` (ISO time, null when the host does not say) is read only while the job is `queued`. */
export type CiJob = Readonly<{ name: string; status: "queued" | "in_progress" | "completed" | "waiting"; conclusion: string | null; queuedAt: string | null }>;

/** One artifact a run uploaded, of any attempt (contract 4.14): when it was created (ISO time) and whether it has expired. */
export type RunArtifact = Readonly<{ createdAt: string; expired: boolean }>;

/**
 * One workflow run on a branch, with its jobs' billable facts (contract 1.22): `headSha` is the commit it ran on and `createdAt` when the host created it (ISO time). Each job carries the labels of the runner it ran on and when it started
 * and completed (ISO times, null until it has), which is all a caller needs to bill it. A run read as settled comes back with `jobs: []`. `attempt` (contract 4.13) is the run's attempt number, 1 for a run never re-run; the jobs of a run answered with it are those of every attempt up to it. A host that does not report it is read as attempt 1.
 */
export type BranchCiRun = Readonly<{
  id: number; headSha: string; createdAt: string; status: "queued" | "in_progress" | "completed"; attempt?: number;
  jobs: readonly Readonly<{ labels: readonly string[]; startedAt: string | null; completedAt: string | null }>[];
}>;

/**
 * One workflow run of a repository as the board reads it for a trigger that never starts (contract 4.7): `workflow` is its workflow's path (`.github/workflows/ci.yml`) and `name` its name, `runId` and `url` the run and its page, `event`
 * what started it (`pull_request_target`), `conclusion` how it ended (`startup_failure`), or null while it has not, and `createdAt` when the host created it (ms).
 */
export type WorkflowRunBrief = Readonly<{ workflow: string; name: string; runId: number; url: string; event: string; conclusion: string | null; createdAt: number }>;

/** A pull request that names a ticket's key (contract 1.18): where it is, its repository (`owner/name`), its state as the host says it, and its body, which is where a `Closes`, `Refs` or `Partial:` line says what it does for the ticket. */
export type NamingPull = Readonly<{ url: string; repo: string; state: "open" | "merged" | "closed"; body: string }>;

/**
 * When and how a pull request ended, as the host reads it (contract 4.12, HEY-171): `state` as the host says it, `mergedAt` and `closedAt` as ISO times (null while it has not merged, or closed), and `mergeCommit` the full SHA of the commit that
 * merged it (null when the host does not say).
 */
export type PullMerge = Readonly<{ state: "open" | "merged" | "closed"; mergedAt: string | null; mergeCommit: string | null; closedAt: string | null }>;

/** The pull request to hand to the arm bot (contract 1.16): its repository, `owner/name`, and its number. */
export type StackMergeRequest = Readonly<{ repo: string; number: number }>;

/** How a role authenticates: as the person's account, or as an installation token of a GitHub App named by id, key file and, when it has several, the installation (`slug` is the login the App's writes carry, without `[bot]`). */
export type RoleIdentity = Readonly<{ mode: "user-accounts" }> | Readonly<{ mode: "github-apps"; appId: string; keyPath: string; installationId?: string; slug?: string }>;

/**
 * Where this machine keeps what a code host's routing is rendered from: the host file's own facts, which are not the plugin's settings and which a plugin cannot import the reader of. `stateEntry(name)` is
 * where the host keeps one named entry of its state directory.
 */
export type HostPlace = Readonly<{
  /** Where the host puts the programs it ships on PATH. */
  binDir: string;
  /** The installed tool's checkout, or undefined on a host that runs the primary project's own `packages/agent-org`. */
  tool: string | undefined;
  /** The primary project's checkout, where the tool's programs are found when `tool` is undefined. */
  checkout: string;
  stateEntry(name: string): string;
}>;

/** What the wrapper is rendered from: the place, the folders of the workers' and the leads' accounts, and each role's identity as the host file declares it (every role is present). */
export type WrapperInputs = Readonly<{ place: HostPlace; accounts: Readonly<{ workers: string; leads: string }>; identity: Readonly<Record<string, RoleIdentity>> }>;

/** The wrapper as an owned file: where it is installed, its mode and the text it must hold, which is null when the plugin's shipped copy cannot be read (never the empty string). */
export type WrapperFile = Readonly<{ target: string; mode: number; expected: string | null }>;

/**
 * One write of the wrapper that is about to happen: `text` over what `installed` holds at `target` (null: nothing there). `allowNoApps` is the host's say-so that it really dropped its Apps.
 * `under` and `realBin` are for a test run: `under` says the process is one, and `realBin` is the real home's bin directory, which a test run may never write.
 */
export type WrapperWrite = Readonly<{ inputs: WrapperInputs; target: string; text: string; installed: string | null; allowNoApps: boolean; under?: boolean; realBin?: string }>;

/**
 * The routing wrapper (contract 1.3). Every operation is synchronous and answers about the inputs it is given; none writes: core writes the file, after asking {@link CodeHostWrapper.refusal}.
 */
export interface CodeHostWrapper {
  /**
   * The wrapper as an owned file. THROWS, naming it, when the shipped text cannot be rendered from the inputs.
   * @param inputs the wrapper's inputs: the host's place, its accounts and each role's identity
   */
  file(inputs: WrapperInputs): WrapperFile;
  /**
   * The roles the inputs declare as Apps, in the order the wrapper lists them.
   * @param inputs the wrapper's inputs
   */
  appRoles(inputs: WrapperInputs): readonly string[];
  /**
   * Why `write.text` must not be written, or null when it may be. A wrapper that names no App while the inputs declare one is refused, and so is one that would drop the Apps the installed copy names unless
   * `allowNoApps`, one that runs its minter from a temporary directory, and, in a test run, any write into the real home's bin directory.
   * @param write the write about to happen: its text, its target and what is installed there
   */
  refusal(write: WrapperWrite): string | null;
  /**
   * What is wrong with the wrapper installed at `target`, said as a reason, or null when it is the one the inputs declare. `installed` is null when there is no file there.
   * @param inputs the wrapper's inputs
   * @param current the wrapper installed at its target, or null where there is no file
   */
  divergence(inputs: WrapperInputs, current: Readonly<{ target: string; installed: string | null }>): string | null;
  /**
   * Whether the installed wrapper's identity block is not the one the inputs declare, which is the one drift a tick mends itself.
   * @param inputs the wrapper's inputs
   * @param installed the installed wrapper's text
   */
  identityStale(inputs: WrapperInputs, installed: string): boolean;
  /**
   * Why `role`'s token cannot be minted with the App the inputs declare for it, or null when it can mint or the role has no App.
   * @param inputs the wrapper's inputs
   * @param role the role whose token is minted
   */
  mintFailure(inputs: WrapperInputs, role: string): string | null;
}

/** An account or organisation whose repositories a person can pick (contract 1.14). The signed-in account is `kind: "account"`. */
export type RepositoryOwner = Readonly<{ login: string; kind: "account" | "organisation" }>;

/** A repository on the code host (contract 1.14): its name, which is the clone's name in the host file, and `owner/name`. */
export type HostRepository = Readonly<{ name: string; fullName: string }>;

/**
 * The repositories a person can pick at onboard (contract 1.14). Every operation is synchronous and acts as the person who runs onboard: their own login, with no role environment, as `repoViewArgs` and `repoCloneArgs` do.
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
export interface CodeHost extends CodeHostPort {
  /** The arguments that ask the host whether the account it acts as can read `repo` (contract 1.7: onboard and the conventions install run them as the person's own login). Not row mode's: every code host has them. */
  repoViewArgs(repo: string): string[];
  /** The arguments that clone `remote` to `path` (contract 1.7; see {@link CodeHost.repoViewArgs}). */
  repoCloneArgs(remote: string, path: string): string[];
  /** The login of the account this host acts as, which is the board's workers' own, or null when it cannot be read. */
  readOwnLogin(): Promise<string | null>;
  /**
   * The feedback on the pull request at `url`, leaving out what `self` wrote and what `alsoIgnore` wrote (the reviewer's, which a worker does not answer and which must never
   * move `feedbackAt`), or null for "could not ask". `reviewComments` (contract 4.2) names the comments that say a review was done, which `commentReviewAtHead` answers; none given leaves that field out.
   */
  readPullFeedback(url: string, self: string, alsoIgnore?: readonly string[], reviewComments?: readonly ReviewCommentMatcher[]): Promise<PullFeedback | null>;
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
   * Puts the `hold:board` label on the pull request at `url` (`on`), or takes it off (contract 1.21), and answers whether the label is now as asked. REJECTS (4.0), with the host's own first line, when it could not ask or was refused. Taking off a label that is not there is done. A host without it cannot hold a pull request
   * from the arm bot, and the board then names the removals alone.
   */
  holdFromQueue?(url: string, on: boolean): Promise<boolean>;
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
   * What the OPEN pull request at `url` holds that its base does not (contract 4.4), read as {@link CodeHost.readClosedWork} reads a closed one: the commits on its head that are not on its base and the files they change, as the host's compare of the base with the head COMMIT reads them. Null for "could not ask":
   * a pull request that is not open, an address that is no pull request of the host, a refused read, an answer it cannot read and a compare cut short of its commits are all null. A pull request whose commits are all on its base answers a {@link ClosedWork} with no commits. A host without it is read as one that cannot be asked.
   */
  readOpenWork?(url: string): Promise<ClosedWork | null>;
  /**
   * One path of `repository` (`owner/name`) read at `ref`, or at the host's default branch when `ref` is undefined (contract 4.5): a file's text, a directory's listing, a file named but not answered (binary, or over the contract's
   * 10 MiB), or `missing` when the host says there is no such repository, path or ref. `path` is empty for the root. Null for "could not ask": a refused read, and an answer it cannot read; null is never "there is no such path".
   * A host without it is read as one that cannot be asked.
   */
  readRepoPath?(repository: string, path: string, ref?: string): Promise<RepoPathRead | null>;
  /**
   * The log of the job behind a failing check, given the address its run reports (`FailingCheck.detailsUrl`), as text, or null for "could not ask": an address that names no job (a commit status
   * reports none) and a log the host would not give are both null. Null is never "the log is empty" (contract 1.5).
   * @param detailsUrl the address the failing check's run reports
   */
  readCheckLog(detailsUrl: string): Promise<string | null>;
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
   * How long the check at `detailsUrl` usually takes (contract 4.17): the durations, in milliseconds and newest first, of the job of the same name in the newest successful runs of the same workflow, or null for "could not ask". Fewer, or none, when the job has seldom run: that
   * is an answer, never null. It may take a call for each run read, so the board asks only about a check that is late already, and keeps the answer. A host without it is read as one that cannot tell.
   */
  readUsualDurations?(detailsUrl: string): Promise<readonly number[] | null>;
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
   * as the sweep; a caller that writes what it read down to compare it with the pull request later (a head, a description) calls this first. A host that holds nothing back has nothing to drop, and is read as one that has it.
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
