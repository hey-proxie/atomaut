import type { CommentBodyRead, CommitLoginRead, RecentRunRead, RedCheckRead } from "../../contracts/code-host-rows-classes.types.ts";

/** The red check of a pull request: the head it was read at, and what its check says. A `null` read is a head with nothing red, or a red check that is not a workflow job. */
export type FakeRedCheck = { headSha: string; read: RedCheckRead | null };

/** A pull request of another repository as the refresh of a merged fix reads it, and the refusal a branch update meets (a conflict). */
export type FakeRefreshPull = { open: boolean; mergedAt: string | null; behindBy: number; updateRefusal: string | null };

/** What a test seeds for this section beyond the world's rows and pull requests. */
export type FakeClasses = {
  /** The red check of a pull request, by `<owner/name>#<number>`. */
  failingChecksOf: Map<string, FakeRedCheck | Error>;
  /** The newest workflow runs on `main`, and the newest that failed for a pull request. */
  recentRuns: { onMain: RecentRunRead[] | Error; failingForPullRequests: RecentRunRead[] | Error };
  /** A workflow job by its id: the first failed step (`null` for none) and its log. */
  jobs: Map<string, { failedStep: string | null; log: string } | Error>;
  /** The files a pull request changes, by `<owner/name>#<number>`; `null` is an answer that is not a list. */
  pullFiles: Map<string, string[] | null | Error>;
  /** The pull requests a refresh reads, by `<owner/name>#<number>`, and the ones whose branch was updated, in order. */
  refreshPulls: Map<string, FakeRefreshPull | Error>;
  branchUpdates: string[];
  /** The pull requests that closed a row, by the row's number. */
  closedBy: Map<number, { number: number; repo?: string }[]>;
  /** The commits of `main` with the login that authored each (its head is the queue section's `mainSha`). */
  commitLogins: CommitLoginRead[] | Error;
  /** A comment as the safe edit reads it, by id, where a test seeds an answer that is not a comment; a comment of a row of the world is a body. */
  commentReads: Map<number, CommentBodyRead | Error>;
  /** The comments handed over on standard input to a row of the checkout `cwd` belongs to, in order. */
  checkoutComments: { number: string; body: string; cwd: string }[];
  /** The listings of closed rows that answer `null`, as the code host's answer does when it is not a listing of rows. */
  notAListing: ("class-rows" | "titled-rows")[];
  /** Called as a listing of closed rows is read, before it answers: which listing, and the class label it narrows to (`null`: the newest-updated closed rows). Throws to refuse that one read and no other. */
  onClosedRowsRead: ((listing: "class-rows" | "titled-rows", classLabel: string | null) => void) | null;
};

/** A read a fake notes in the world, which gives the value it reads. */
export type NotedRead<T> = () => T;
