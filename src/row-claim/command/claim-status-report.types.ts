import type { ClaimedObjects,ClaimStatus } from "../claim-record-reading.types.ts";

/** A claimed row's facts as its status is printed: its number, title, claim status, body and the branch and worktree it recorded. */
export type TrackerStatusInputs = { issueNumber: number; title: string; status: ClaimStatus; body: string | null; recorded: ClaimedObjects; };

/** An unclaimed row as it is printed: its number, title and who filed it. */
export type UnclaimedRow = { issueNumber: number; title: string; filedBy: string; };

/** The facts of a row's status: its title and claim status. */
export type StatusFacts = { title: string; status: ClaimStatus; };

/** The body of a row, `null` on a failed lookup, and the branch and worktree its claim recorded. */
export type StatusRecord = { body: string | null; recorded: ClaimedObjects; };

/** What a failed spawn of a command says on the way out: its output, its error output and its status. */
export type SpawnFailure = { stdout?: string; stderr?: string; status?: number; };
