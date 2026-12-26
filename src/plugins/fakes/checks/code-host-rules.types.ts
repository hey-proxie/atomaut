import type { CrossReferencingPull, OpenPullReview, PullCommit } from "../../contracts/code-host-rows-facts.types.ts";
import type { FakeRowPull } from "../code-host-rows-world/index.types.ts";

/** What the claim's rules read of the world beyond its rows and pull requests. */
export type FakeRules = {
  /** The pull requests of repositories other than the world's own, by `owner/name` then number. */
  otherRepos: Map<string, Map<number, FakeRowPull>>;
  /** What the list of open pull requests answers for a pull request beyond what the pull request itself holds (its head, decision and author): its reviews, or any field laid over the derived answer. */
  reviews: Map<number, Partial<OpenPullReview>>;
  /** The commits of a pull request. */
  commits: Map<number, PullCommit[]>;
  /** The items that cross-reference a row, by `owner/name#number`; an `Error` is a refused read of just that timeline. */
  crossReferences: Map<string, CrossReferencingPull[] | Error>;
  /** Rows whose answer carries no `body` key at all, as a `gh` that was asked the wrong question answers. */
  bodyless: Set<number>;
  /** Rows whose shape is answered with the body alone: no labels and no `blockedBy` edge, as a lookup that did not carry them. */
  uncarried: Set<number>;
  /** The sub-issues of a row, by number. */
  subIssues: Map<number, number>;
  /** What the listing of open pull requests answers where it differs from the files a pull request changes: the first page, and how many it changes in all. */
  listings: Map<number, { listed: string[]; changedFiles: number }>;
  /** Repositories whose list of open pull requests cannot be read, and pull requests whose files cannot be paged. */
  listRefused: Map<string, Error>;
  pagedFilesRefused: Map<number, Error>;
  /** What comparing a commit with `main` answers, by sha: the answer, or `null` for "GitHub cannot say". */
  compare: Map<string, { status: string; files: string[] } | null>;
};

/** A label of a row or pull request as GitHub's connection answers it: its name. */
export type LabelNode = { name: string };

/** The `blockedBy` edge of a row as GitHub answers it: each blocker, with the state it is in. */
export type BlockedByEdge = { nodes: { number: number; state: string }[] };
