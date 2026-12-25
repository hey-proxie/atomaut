import type { ReviewerBoard } from "../../../src/plugins/manifest.types.ts";

/** The pull request and head a verdict file must be for, and the board's reader of verdict lines. */
export type WantedVerdict = { number: number; head: string; verdict: ReviewerBoard["verdict"] };

/** A verdict file and when it was last written, in milliseconds. */
export type VerdictFile = { path: string; at: number };
