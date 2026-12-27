import type { NotFound } from "../../lib/test-runs/runner-comparison.types.ts";

/** How a worktree's reading is taken: whether the project's `main` still declares the dependency. */
export type WorktreeReadOptions = { declared?: boolean };

/** The release tags, and the cut time of the newest one, that a case replaces in place of the defaults. */
export type AgreementOverrides = { tags?: string[]; tagsUnread?: boolean; newestCutAt?: number; ageUnknown?: boolean };

/** A worktree's reading when its copy resolves to a version. */
export type ResolvedWorktree = { resolved: string };

/** A worktree's reading when its copy cannot be parsed. */
export type UnreadableCopy = { unreadable?: string };

/** A last CI run's reading when it names a version. */
export type CiRunVersion = { version: string };

/** A last CI run's reading when its version may be none. */
export type NullableCiRunVersion = { version: string | NotFound };

/** A last CI run's reading when it names a version and the runner that reported it. */
export type PinnedCiRun = { version: string; runner: string };

/** A last CI run's reading when it cannot be read, naming the runner that was asked. */
export type UnreadableCiRun = { unreadable?: string; runner: string };
