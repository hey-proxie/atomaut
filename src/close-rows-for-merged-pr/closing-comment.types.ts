import type { ClosureBasis } from "./closure-plan.types.ts";

/** The pull request and the row a closing comment is for: the row, the pull request's number and the merge sha */
export type MergedRowRef = { rowNumber: number; prNumber: string; sha: string; };

/** The facts a closing comment is written from: the pull request, its merge sha, the sessions still owing an answer, and the basis */
export type ClosingCommentParts = { prNumber: string; sha: string; owedBy?: string[]; basis?: ClosureBasis; };

/** What the sentence a closing comment opens with is written from: the merged row and the basis of the closure */
export type OpeningSentenceInput = MergedRowRef & { basis: ClosureBasis; };
