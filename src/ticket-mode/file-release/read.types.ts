/** What the release read passes around (HEY-595). Types only. */
import type { FileRelease } from "../board-view/file-holds/file-release.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Git } from "../worktree-ready/index.types.ts";

/** One branch of a worktree, compared with the default branch `base`. */
export type BranchRead = Readonly<{ git: Git; worktree: string; base: string; ref: string }>;

/** The working note a read was made for. */
export type NoteStamp = Pick<FileRelease, "at" | "idleSince">;

/** What a read found: the unmerged files, or why it could not say. */
export type Found = Readonly<{ unmerged?: readonly string[]; why?: string }>;

/** One read to record: the run as it was when the read began, what it found and when. */
export type ReadResult = Readonly<{ run: Entry; found: Found; readAt: number }>;

/** A change to one ticket's queue entry. */
export type EntryChange = (entry: Entry) => Entry;
