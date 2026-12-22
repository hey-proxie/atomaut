/**
 * Split out of `src/plugins/contracts/code-host.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: BranchCiRun, DEPENDENCY_PULL_AUTHOR, DefaultBranchRed, DependencyPull, FailingCheck, HostPlace, MergeFlow, PullMerge, PullQueue, QueueRemoval, RetargetRequest, Review, ReviewClaimWrite, ReviewDecision, ReviewState, ReviewTrust, StackMergeFacts, StackSettle, UpdateBranchResult, WorkflowRunBrief. The reasoning each declaration carries moved with it.
 */
// @ts-check

/** The account the host's dependency bot opens its pull requests as (contract 1.19): the only author {@link CodeHost.openDependencyPulls} returns. */
export const DEPENDENCY_PULL_AUTHOR = "dependabot[bot]";

/** An open pull request the dependency bot opened (contract 1.19). `body` is OUTSIDE INPUT: the bot copies a package's release notes into it. */
export type DependencyPull = Readonly<{ url: string; number: number; title: string; headRefName: string; headSha: string; author: typeof DEPENDENCY_PULL_AUTHOR; body: string }>;

/** A check failing on a pull request's head: its name and the address of the page its run reports (an Actions job's, which names the log to read), or null. */
export type FailingCheck = Readonly<{ name: string; detailsUrl: string | null }>;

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

/**
 * Whether a repository can merge a pull request by itself (contract 1.25): `autoMerge` is whether the repository allows auto-merge, and `armWorkflow` whether its default branch (`defaultBranch`) holds the arm workflow, `.github/workflows/auto-arm.yml`, that turns it on for a pull request. A repository that
 * lacks either has no merge flow: an approved pull request in it waits for a person. Only a pull request into the default branch goes through the merge queue, so the board calls no other stuck.
 * A PRIVATE repository on a plan with no rulesets has no merge queue either (contract 1.27): its flow is the merge bot, `mergeBot` being whether its default branch holds `.github/workflows/merge-bot.yml` (A11-291).
 */
export type MergeFlow = Readonly<{ autoMerge: boolean; armWorkflow: boolean; defaultBranch: string; private: boolean; mergeBot: boolean }>;

/**
 * One claim to write on `head` of `repository`: a status with `description`, written as the reviewer role, whose environment (`reviewerEnvironment`, the account folder and token the reviewer acts
 * with) is `environment`.
 */
export type ReviewClaimWrite = Readonly<{ repository: string; head: string; description: string; environment: Readonly<Record<string, string>> }>;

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

/**
 * When and how a pull request ended, as the host reads it (contract 4.12, HEY-171): `state` as the host says it, `mergedAt` and `closedAt` as ISO times (null while it has not merged, or closed), and `mergeCommit` the full SHA of the commit that
 * merged it (null when the host does not say).
 */
export type PullMerge = Readonly<{ state: "open" | "merged" | "closed"; mergedAt: string | null; mergeCommit: string | null; closedAt: string | null }>;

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
