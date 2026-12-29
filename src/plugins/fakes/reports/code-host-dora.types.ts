import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { ComparisonPage, ReleaseRecord } from "../../contracts/code-host-rows/answer-shapes.types.ts";

/** What the DORA reader reads of the world. */
export type FakeDora = {
  /** The commit a ref names, by `repo@ref`: its sha and its parents' shas. */
  commits: Map<string, { sha: string; parents: string[] }>;
  /** The releases of a repository, as GitHub states them (`tag_name`, `published_at`, `draft`, `body`). */
  releases: Map<string, ReleaseRecord[]>;
  /** Whether a repository has issues enabled; absent is enabled. */
  issuesEnabled: Map<string, boolean>;
  /** The pages of a comparison, by `repo@base...head`. */
  ranges: Map<string, ComparisonPage[]>;
  /** The merge commit and merge time of a pull request, by `repo#number`. */
  merges: Map<string, { mergeCommit: { oid: string } | null; mergedAt: string | null }>;
  /** Repositories whose every read is refused, with the refusal (a `gh` that hung or failed for that repository only). */
  unreadable: Map<string, Error>;
};

export type Operations = Pick<CodeHostRows, "commitAndParentsTextOf" | "releasesOf" | "hasIssuesEnabled" | "compareRangeOf" | "pullMergeOf">;
