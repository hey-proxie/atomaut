import type { RawWaitRow, RefFact } from "../holds/wait-condition.types.ts";
import type { PullRequestRef } from "../pulls/pr-state/pr-hold-state.ts";

/**
 * The pull request a hold is about, with its repository (`owner/repo`) and the project's key for it: `""` is the first repository (#3479).
 */
export type HeldPr = { number: number, repo: string, key: string };

/** The aim a call gets when its repository is named: the repository, or nothing for a call that is aimed at the first one. */
export type AimedRequest = { repo?: string };

/** A repository and the number of a row or pull request in it. */
export type RowTarget = { repo: string; number: number; };

/** What a target row reads as: its fact, the open pull requests that name it, and the raw row. */
export type TargetFacts = { fact: RefFact; openPullRequests: PullRequestRef[]; row: RawWaitRow; };

/** What a held pull request's auto-merge read gives: its auto-merge request, when it has one. */
export type AutoMergeReadout = { autoMergeRequest?: unknown; };
