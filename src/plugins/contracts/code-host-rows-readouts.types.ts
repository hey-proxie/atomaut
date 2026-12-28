/** Types of code-host-rows-readouts. */

import type { RowsRun } from "./code-host-rows/record-shapes.types.ts";

/** A workflow as REST states it: the path of its file and whether it is enabled (`state`); either is absent where the answer carries none. */
export type WorkflowDefinition = { path?: string; state?: string };

/** A release as the release-behind-main reading lists it: its tag and when it was published, each `null` where GitHub gave none. */
export type PublishedRelease = { tag: string | null; at: string | null };

/** A commit of `main` under one path, as the listing projects it: its sha, its committer date (ISO) and how many parents it has (a merge commit has two). */
export type PathCommit = { sha: string; at: string; parents: number };

/** A file one commit changed, with the path it had before when it was renamed. */
export type CommitFile = { filename?: string; previous_filename?: string };

/** A pull request a commit came in by, with its body (`null` where it has none). */
export type CommitPull = { number: number; body: string | null };

/** A pull request GitHub associates with a commit, with the sha of its head. */
export type AssociatedPull = { number: number; headRefOid: string };

/** What the reviewer's depth reads of a pull request, as numbers and text (an absent count is `NaN`, an absent title or body `""`). */
export type PullDepthFacts = { changedFiles: number; additions: number; deletions: number; title: string; body: string };

/** A row or pull request of the issues listing, projected to what the branch inventory reads: its state upper-cased, whether it is a pull request, and its label names. */
export type ProjectedIssue = { number: number; state: "OPEN" | "CLOSED"; isPullRequest: boolean; labels: string[] };

/** A timeline event of a row as the branch inventory reads the claim history: what happened and, for a label event, which label. */
export type TimelineEvent = { event: string; label?: { name: string } };

/** What a probe's page lists besides its tag (agent-org#1207): the newest `updated_at` among its items and how many there are. */
export type ProbeFacts = { newest: string | null; count: number };

/** How one conditional probe answered: the HTTP status (`null` when none was printed), the tag with its `W/` removed (`null` when none), and what a 200 body listed (`undefined` when it listed nothing readable). */
export type ProbeReading = { status: number | null; etag: string | null; facts: ProbeFacts | undefined };

/**
 * A refused read throws, or answers `null` where its name says so; none answers an empty list for "could not ask".
 * What a caller decides from a refusal stays in the caller.
 */
export interface RowsReadouts {
  /**
   * Every tracked file of the default branch of `repo`, from its recursive tree. THROWS when the read is refused or the tree was cut short (GitHub's `truncated`): a cut tree is never a shorter list.
   *
   * @param request the repo whose tree is read, and the `run` that makes the read
   * @param request.repo the repo whose tree is read
   * @param request.run the `run` that makes the read
   */
  treeFilesOf(request: { repo: string; run: RowsRun }): string[];

  /**
   * The workflow file `workflow` of `repo`, as REST states it. THROWS when the read is refused or is not JSON.
   *
   * @param request the repo, the workflow's file name, and the `run` that makes the read
   * @param request.repo the repo the workflow belongs to
   * @param request.workflow the workflow's file name
   * @param request.run the `run` that makes the read
   */
  workflowDefinitionOf(request: { repo: string; workflow: string; run: RowsRun }): WorkflowDefinition | null;
  /**
   * `path` of `repo` as `ref` holds it, or its default branch when no `ref` is given, raw text. THROWS when the read is refused. A host of contract 5.12 or older ignores `ref`.
   *
   * @param request the repo, the path of the file, and the `run` that makes the read
   * @param request.repo the repo the file belongs to
   * @param request.path the path of the file from the repository's root
   * @param request.ref the branch to read (contract 5.13); the default branch when absent
   * @param request.run the `run` that makes the read
   */
  rawFileTextOf(request: { repo: string; path: string; ref?: string; run: RowsRun }): string;
  /**
   * The newest `perPage` runs of `workflow` that a `schedule` started, as REST lists them (`id`, `event`, `created_at`, `conclusion`, `status`); `undefined` when the answer carries no list. THROWS when the read is refused or is not JSON.
   *
   * @param request the repo, the workflow, how many runs to list, and the `run` that makes the read
   * @param request.repo the repo the workflow belongs to
   * @param request.workflow the workflow's file name
   * @param request.perPage how many runs to list
   * @param request.run the `run` that makes the read
   */
  scheduledRunsOf(request: { repo: string; workflow: string; perPage: number; run: RowsRun }): { id: number; event: string; created_at: string; conclusion: string | null; status: string | null }[] | undefined;
  /**
   * The bodies of the comments of row `issue` of `repo`, every page, from `since` (ISO) on when it names one. THROWS when the read is refused or an answer is not a list of pages.
   *
   * @param request the repo, the row's number, how many comments a page holds, the ISO time the comments start from or null for all, and the `run` that makes the read
   * @param request.repo the repo the row belongs to
   * @param request.issue the row's number
   * @param request.perPage how many comments a page holds
   * @param request.since the ISO time the comments start from, or null for all of them
   * @param request.run the `run` that makes the read
   */
  reportCommentBodiesOf(request: { repo: string; issue: number; perPage: number; since: string | null; run: RowsRun }): string[];

  /**
   * The newest `window` releases of `repo` that are not drafts, with their tag and publish time. THROWS when the read is refused, is not JSON, or does not answer a list.
   *
   * @param request the repo, how many releases to read, and the `run` that makes the read
   * @param request.repo the repo the releases belong to
   * @param request.window how many releases to read
   * @param request.run the `run` that makes the read
   */
  publishedReleasesOf(request: { repo: string; window: number; run: RowsRun }): PublishedRelease[];
  /**
   * One page of the commits of `main` under `path`, newest first, since `since` (ISO) when it names one. THROWS when the read is refused, is not JSON, or does not answer a list.
   *
   * @param request the repo, the path, the page and how many commits a page holds, the ISO time the commits start from or null for all, and the `run` that makes the read
   * @param request.repo the repo the commits belong to
   * @param request.path the path the commits changed
   * @param request.page the page to read
   * @param request.perPage how many commits a page holds
   * @param request.since the ISO time the commits start from, or null for all of them
   * @param request.run the `run` that makes the read
   */
  pathCommitsPageOf(request: { repo: string; path: string; page: number; perPage: number; since: string | null; run: RowsRun }): PathCommit[];
  /**
   * The files one commit changed (at most the three hundred GitHub lists). THROWS when the read is refused, is not JSON, or does not answer a list.
   *
   * @param request the repo, the commit's sha, and the `run` that makes the read
   * @param request.repo the repo the commit belongs to
   * @param request.sha the commit's sha
   * @param request.run the `run` that makes the read
   */
  commitFilesOf(request: { repo: string; sha: string; run: RowsRun }): CommitFile[];
  /**
   * The pull requests one commit came in by, with their bodies. THROWS when the read is refused, is not JSON, or does not answer a list.
   *
   * @param request the repo, the commit's sha, and the `run` that makes the read
   * @param request.repo the repo the commit belongs to
   * @param request.sha the commit's sha
   * @param request.run the `run` that makes the read
   */
  commitPullsOf(request: { repo: string; sha: string; run: RowsRun }): CommitPull[];

  /**
   * Pull request `number` of `repo`: how many files it changes, its added and removed lines, its title and body. THROWS when the read is refused or is not JSON.
   *
   * @param request the repo, the pull request's number, and the `run` that makes the read
   * @param request.repo the repo the pull request belongs to
   * @param request.number the pull request's number
   * @param request.run the `run` that makes the read
   */
  pullDepthFactsOf(request: { repo: string; number: number; run: RowsRun }): PullDepthFacts;
  /**
   * The file names of pull request `number`, the first `perPage` of them. THROWS when the read is refused or is not a list.
   *
   * @param request the repo, the pull request's number, how many names to read, and the `run` that makes the read
   * @param request.repo the repo the pull request belongs to
   * @param request.number the pull request's number
   * @param request.perPage how many file names to read
   * @param request.run the `run` that makes the read
   */
  pullFilenamesPageOf(request: { repo: string; number: number; perPage: number; run: RowsRun }): string[];
  /**
   * The body of row `number` of `repo` (`""` where it has none), over REST. THROWS when the read is refused or is not JSON.
   *
   * @param request the repo, the row's number as a number or its text, and the `run` that makes the read
   * @param request.repo the repo the row belongs to
   * @param request.number the row's number, as a number or its text
   * @param request.run the `run` that makes the read
   */
  restRowBodyOf(request: { repo: string; number: number | string; run: RowsRun }): string;

  /**
   * Every pull request GitHub associates with commit `sha` of `repo`, each with its number and the sha of its head. THROWS when the read is refused or does not answer a list.
   *
   * @param request the repo, the commit's sha, and the `run` that makes the read
   * @param request.repo the repo the commit belongs to
   * @param request.sha the commit's sha
   * @param request.run the `run` that makes the read
   */
  commitAssociatedPullsOf(request: { repo: string; sha: string; run: RowsRun }): AssociatedPull[];
  /**
   * EVERY file name of pull request `number`, through REST's pages. THROWS when the read is refused.
   *
   * @param request the repo, the pull request's number as a number or its text, and the `run` that makes the read
   * @param request.repo the repo the pull request belongs to
   * @param request.number the pull request's number, as a number or its text
   * @param request.run the `run` that makes the read
   */
  pullFilenamesOf(request: { repo: string; number: number | string; run: RowsRun }): string[];

  /**
   * The head branch of every OPEN pull request of `repo`, over REST. THROWS when the read is refused.
   *
   * @param request the repo, and the `run` that makes the read
   * @param request.repo the repo whose pull requests are read
   * @param request.run the `run` that makes the read
   */
  openPullHeadRefsOf(request: { repo: string; run: RowsRun }): string[];
  /**
   * Every row and pull request of `repo`, any state, over REST, in one paginated listing, projected to {@link ProjectedIssue}. THROWS when the read is refused or a line is not JSON.
   *
   * @param request the repo, and the `run` that makes the read
   * @param request.repo the repo whose rows and pull requests are listed
   * @param request.run the `run` that makes the read
   */
  issueProjectionOf(request: { repo: string; run: RowsRun }): ProjectedIssue[];
  /**
   * The timeline of row `number` of `repo`, every page. THROWS when the read is refused or is not JSON.
   *
   * @param request the repo, the row's number, and the `run` that makes the read
   * @param request.repo the repo the row belongs to
   * @param request.number the row's number
   * @param request.run the `run` that makes the read
   */
  rowTimelineEventsOf(request: { repo: string; number: number; run: RowsRun }): TimelineEvent[];

  /**
   * ONE conditional GET of REST `path`, with its response headers: `etag` is sent as `If-None-Match` when it names one. The code host starts the program itself (the caller needs the status line of the answer, which a
   * runner that throws on a non-zero exit cannot give: `gh api` exits 1 on a 304), cut at `timeoutMs`, with `maxBuffer` of output. NEVER THROWS: a program that could not start or was cut answers no status.
   *
   * @param request the REST path, the tag sent as `If-None-Match` or undefined, the time limit in milliseconds, and the most output it may print
   * @param request.path the REST path to read
   * @param request.etag the tag sent as `If-None-Match`, or undefined when there is none
   * @param request.timeoutMs the time limit in milliseconds
   * @param request.maxBuffer the most output the program may print
   */
  conditionalProbeOf(request: { path: string; etag: string | undefined; timeoutMs: number; maxBuffer: number }): ProbeReading;
}
