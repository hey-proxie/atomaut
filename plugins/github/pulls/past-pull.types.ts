/** Types of `past-pull.ts`. */
import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

export type PastPullArguments = { repo: string; number: number; run: RowsRun };

export type NamingArguments = { repo: string; text: string; run: RowsRun };

/** What the code host answers of a pull request, or one comment or review: each has the fields it has. */
export type PastRecord = {
  created_at?: string;
  merged_at: string | null;
  submitted_at?: string;
  path?: string;
  body: string | null;
  user: { login?: string } | null;
};

/** A pull request, which names the commit its base branch was at and its head. */
export type PastPullRecord = PastRecord & { base: { sha: string }; head: { sha: string } };

/** What the code host answers when two commits are compared. */
export type PastComparison = { merge_base_commit?: { sha: string } };

export type SearchedCommits = { items: { sha: string; commit: { message: string; committer: { date: string } } }[] };
