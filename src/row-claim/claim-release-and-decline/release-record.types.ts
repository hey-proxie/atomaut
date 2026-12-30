import type { ReleasedRecord } from "./decline-labels.types.ts";

/** The release record of a row: the session that released it, and what the claim recorded. */
export type ReleaseRecordInput = { session: string; recorded: ReleasedRecord; };

/** What a claim record comment says: its session, the objects it names, its scope, and whether it releases the row. */
export type ClaimRecordCommentInput = { session: string; branch?: string; worktree?: string; nothing?: string; scope?: string; released?: boolean; };

/** The objects a claim record names: its branch, its worktree and the reason it names nothing. */
export type RecordedObjectsInput = { branch?: string; worktree?: string; nothing?: string; };
