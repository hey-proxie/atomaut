/** A release's merged pull request, with its repository key when it is in another tracked repository. */
export type MergedPrNamed = { mergedPr?: number; mergedPrRepoKey?: string; };
/** A release's open pull requests, each with its repository key when it is in another tracked repository. */
export type OpenPrsNamed = { openPrs?: number[]; openPrRepoKeys?: (string | undefined)[]; };
/** Why and for what a claim is released, carried by a stall order so the performer can act. */
export type ReleaseRequest = { row: number, tracker?: string, session: string, why: "stalled" | "blocked" | "merged" | "gone" | "closed" | "wait", branch: string | null, worktree: string | null, idleMinutes: number | null, nudgedAt: number | null, edges?: number[], waiting?: string, mergedPr?: number, mergedPrRepoKey?: string, mergedPrHead?: string, openPrs?: number[], openPrRepoKeys?: (string | undefined)[], answer?: string, interrupt?: boolean, nudges?: number };
