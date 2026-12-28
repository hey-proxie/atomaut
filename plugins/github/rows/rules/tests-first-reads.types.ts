import type { RowsRun as Run } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of `testsFirstReadsOf`. */
export type TestsFirstReadsOfArguments = {
  repo: string; number: number; head: string; author: string | null; rows: { repo: string; number: number; }[];
  pathsOf: (rowBody: string) => string[]; isApproval: (reviewBody: string) => boolean;
};

/** The arguments of `testPathsNamedBy`. */
export type TestPathsNamedByArguments = { repo: string; number: number; };

/** Names the paths that a row body names. */
export type PathsOf = (rowBody: string) => string[];

/** The arguments of `filesBetween`. */
export type FilesBetweenArguments = { repo: string; base: string; head: string; run: Run; };

/** The arguments of `approversOf`. */
export type ApproversOfArguments = {
  repo: string; number: number; head: string; author: string | null; paths: string[]; isApproval: (body: string) => boolean; run: Run;
};

/** What `submittedReviewsOf` answers. */
export type SubmittedReviewsOfResult = { reviewer: string; state: string; body: string | null; commitId: string; };
