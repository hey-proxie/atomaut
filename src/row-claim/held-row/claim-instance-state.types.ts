import type { ClaimIdentity } from "../index.types.ts";

/** What the asking session's instance holds: whether it is a spare, and the rows it holds. */
export type InstanceHold = { spare: boolean; rows: number[]; };

/** The inputs a claim is checked with against its tracker: its mode, its tracker key, its row, and the session and worktree it names. */
export type TrackerClaimInputs = { mode: "dispatch" | "claim" | "decline" | "conflict"; key: string; number: number; session?: string; worktree?: string; };

/** A claim's row, and the worktree it names, when one is named. */
export type ClaimWorktreeInputs = ClaimIdentity & { worktree?: string; };

/** A claim's row, and the session it names, when one is named. */
export type ClaimSessionInputs = ClaimIdentity & { session?: string; };

/** The worktree directory name and the spawned session name of a claim's row. */
export type ClaimNames = { worktree: string; session: string; };
