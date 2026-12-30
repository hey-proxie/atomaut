/**
 * The types of `subject.ts`.
 */

import type { Gh } from "../github-reads/github-events.types.ts";

/** The reader of `gh api` answers: a call with its arguments, which returns the answer or throws. */
export type GhApiReader = Gh;

/** The rows or pull requests a number is about. */
export type RowSubjects = { rows: number[]; prs: number[]; };

/** A pull request the row's own timeline names, as its `cross-referenced` event carries it. */
export type ClosingIssue = { number: number; body: string | null; pull_request?: unknown; repository_url?: string; };

/** One event of a row's timeline, as far as the pull requests that close the row are read from it. */
export type CrossReference = { event?: string; source?: { issue?: ClosingIssue }; };

/** The part of a `gh api` failure that says why it failed. */
export type GhFailure = { stderr?: string; };

/** The inputs of the pull requests that close one row. */
export type PullsClosingRead = { row: number; rowRepo: string; gh: GhApiReader; };
