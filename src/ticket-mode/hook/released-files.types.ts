/** The mark the board writes beside a run's outcome file for the files it gave up (HEY-595). Types only. */

/** A path the run may not change: with the run that holds it, when one does. */
export type MarkedPath = Readonly<{ path: string; key?: string; pull?: string }>;

/** A tool call as the hook judges it, with `git` run in a folder of the caller's choice. */
export type ReleasedCall = Readonly<{ ticketDirectory: string; tool: string; input: Record<string, unknown>; cwd?: string; git: (directory: string, arguments_: string[]) => string }>;

/** A tree a command pushes from: whether it commits first, and how to ask git in it. */
export type PushedTree = Readonly<{ directory: string; afterCommit: boolean; git: ReleasedCall["git"] }>;

/**
 * `folder` holds the run's worktrees, one for each repository, and `branch` is its ticket's. `paths` are `<repo>:<path>`, a folder ending in `/` and a whole repository being `<repo>:`; `except` are the files under
 * one of them that the run still holds.
 */
export type ReleasedMark = Readonly<{ folder: string; branch: string; paths: readonly MarkedPath[]; except: readonly string[] }>;
