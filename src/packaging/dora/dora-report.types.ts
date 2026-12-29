import type { MergedPr, Regression, Release } from "../../dora/index.types.ts";

/** One fixture repository's world: its releases, merged pull requests, regressions and linear history, each null when it cannot be read. */
export interface World { releases: Release[] | null; prs: MergedPr[] | null; regressions: Regression[] | null; history: string[] }

/** The window merged pull requests are read from: the date they must be merged on or after, or null for all of them. */
export interface MergedSince { since: string | null }

/** Two commits of a history, the base and the head, whose range is read between them. */
export interface CommitRange { base: string; head: string }

/** A release as the fixtures build it: its id, when it was published, the commit it was cut from, and whether it is deprecated. */
export interface ReleaseFixture { id: string; publishedAt: string; commit: string; deprecated?: boolean }

/** A merged pull request as the fixtures build it: its number, when it merged, its merge commit and the paths it changed. */
export interface PullRequestFixture { number: number; mergedAt: string; mergeCommit: string; paths: string[] }
