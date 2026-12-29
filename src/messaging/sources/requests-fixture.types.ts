import type { SummaryReader } from "./summary.types.ts";

/** The options of `brief`: the comment's optional fields. */
export type BriefOptions = { lines?: string; } & Record<string, unknown>;

/** The read methods a fixture answers, by name. */
export type ReadsByName = Pick<SummaryReader, "issuesLabelled" | "mergedPullsSince" | "redPulls"> & { issueComments: () => Promise<unknown[]> };

/** A labelled row as the fixture's host lists it. */
export type FixtureIssue = { number: number; title: string; url: string; comments: unknown; updatedAt?: string };
