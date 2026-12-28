import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read about one ref of a repository: the repository, the tag or sha, and the executor that asks. */
export type RepositoryRefArguments = { repo: string; ref: string; run: RowsRun };

/** The arguments of a comparison of two refs of a repository, and the executor that asks. */
export type RepositoryComparisonArguments = { repo: string; base: string; head: string; run: RowsRun };

/** The merge commit of a pull request, and when it merged. */
export type PullMergeFacts = { mergeCommit: { oid?: string } | null; mergedAt: string | null };

/** A value cast past the type of a repository read, which these tests build partially. */
export type UncheckedValue = any;

/** The arguments of a test's read of a repository's tags under one budget and one limit per call. */
export type ReadWithArguments = { tags: number; budgetMs: number; timeoutMs: number; prSleepMs?: number };

/** One call a test's stand-in program received: its command line, and the timeout it ran under. */
export type CallRecord = { line: string; timeoutMs: number | undefined };
