import type { AssociatedPull, CommitFile, CommitPull, ProbeReading, RowsReadouts } from "../../contracts/code-host-rows-readouts.types.ts";
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";

/** A workflow as the CI-health reading reads it: the path of its file, whether it is enabled, and the runs a `schedule` started (newest first, as REST lists them). */
export type FakeWorkflow = { path: string; state: string; scheduledRuns: { id: number; event: string; created_at: string; conclusion?: string | null; status?: string | null }[] };

/** A commit of `main` as release-behind-main reads it: when it was committed, how many parents it has (a merge commit has two; absent is one), the files it changed and the pull requests it came in by. */
export type FakeCommit = { sha: string; at: string; parents?: number; files: CommitFile[]; pulls: CommitPull[] };

/** A repository's history as release-behind-main reads it: its releases (`draft` ones are left out of the listing) and the commits of `main`. */
export type FakeHistory = { releases: { tag: string; publishedAt: string; draft?: boolean }[]; commits: FakeCommit[] };

/** A pull request as the review depth and the authorship check read it, where the world's own pull request does not hold it (another repository's, or one with line counts). */
export type FakePullDetail = { title: string; body: string; additions: number; deletions: number; files: string[]; changedFiles?: number };

/** What the read-only reporters read of the world beyond its rows and pull requests. */
export type FakeReadouts = {
  /** The tracked files of a repository's default branch, or the error reading them throws; by `owner/name`. */
  trees: Map<string, readonly string[] | Error>;
  /** The workflows of a repository, by `owner/name/<file name>`; and the text of a file, by `owner/name:<path>`. */
  workflows: Map<string, FakeWorkflow>;
  files: Map<string, string>;
  /** The releases and commits of a repository, by `owner/name`. */
  histories: Map<string, FakeHistory>;
  /** A pull request's detail, by `owner/name#number`; the pull requests GitHub associates with a commit, by `owner/name@sha`. */
  pulls: Map<string, FakePullDetail>;
  associated: Map<string, AssociatedPull[]>;
  /** What a conditional probe of a REST path answers, by path; and every ask made so far, in order (`etag` is what the caller sent as `If-None-Match`, `undefined` when it sent none). */
  probes: Map<string, ProbeReading>;
  probeAsks: { path: string; etag: string | undefined }[];
};

/** The operations of the read-only reporters over the world. */
export type ReadoutsOperations = Pick<CodeHostRows, keyof RowsReadouts>;

/** The page, page size and time a test asks of the commits under a path; each one it leaves out takes its default. */
export type PathCommitsOver = { page?: number; perPage?: number; since?: string | null };

/** The arguments of a read of the commits that touch a path, one page at a time. */
export type PathCommitsQuery = { repo: string; path: string; page: number; perPage: number; since: string | null };

/** The arguments of a read of one workflow of a repository. */
export type WorkflowRead = { operation: string; repo: string; workflow: string };
