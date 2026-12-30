/** Part of a queue entry (`../queue-entry.types.ts`): the blockers and paths that hold a run back, what it has pushed, and its conflicts. Types only. */
import type { Blocker } from "../../../../plugins/contracts/tracker-records.types.ts";
import type { MovedPath, ReplanMove } from "../../../board-view/file-holds/moved-paths.types.ts";
import type { OverlapStackRecord } from "../../../board-view/file-holds/overlap-stack.types.ts";

/** The fields of a queue entry for the blockers and paths that hold a run back, what it has pushed, and its conflicts. */
export type EntryPaths = Readonly<{
  /** The tickets that block this one, as last read while it is queued; unset until the tracker has been asked. */
  blockers?: readonly Blocker[];
  /** When `blockers` was last read from the tracker (the pool's clock, A11-364): the age of what the board knows. A read older than `BLOCKERS_MAX_AGE_MS` is read again before the run starts. */
  blockersReadAt?: number;
  /** Why the last read of `blockers` failed, and when the board asks again (A11-364). Holds the run only while its blockers are unread or too old to start on; cleared by the next read. */
  blockersFailure?: Readonly<{ error: string; retryAt: number }>;
  /**
   * The repository-prefixed paths its plan says its work touches (`repo:path`, `overlap.ts`), as last read while it is queued. Unset until the
   * plan has been read; empty when the plan declares none. A run's footprint, with the files of its open pull requests, is what a run waits on
   * ({@link overlapWait}).
   */
  paths?: readonly string[];
  /** The paths its ticket's Region names (`region-claims.ts`), as last read while it is queued or live; see `ViewEntry`. A queued run with no plan paths and no pull request claims them. */
  regionPaths?: readonly string[];
  /** The files its repositories declare generated, as `<repo>:<path>` (A11-558), stamped on the run by each pass from the board's last read of the declarations; see `ViewEntry`. */
  generated?: readonly string[];
  /** The paths this run claims that a merged pull request moved, stamped on the run by each pass from the board's last read of its clones (HEY-444); see `ViewEntry`. */
  movedPaths?: readonly MovedPath[];
  /** The moves a re-plan was queued with; see `ViewEntry`. */
  movedFor?: readonly ReplanMove[];
  /** The moves, as `<repo>:<path>@<commit>`, that the plan now being written was or had been told of: its stamp lists them. Dropped once it is stamped. */
  movedTold?: readonly string[];
  /** The board's `tickets.neverHold` entries (HEY-319), stamped on the run by each pass; see `ViewEntry`. */
  neverHold?: readonly string[];
  /** The run this one was started stacked on because their files overlap (A11-374); see `OverlapStackRecord`. */
  overlapStack?: OverlapStackRecord;
  /** The commit this run's own branch is at on the remote of its repository, once the board read it pushed (A11-374); see `ViewEntry`. */
  pushed?: Readonly<{ repo: string; head: string }>;
  /** The files this run's worktree has committed beyond its repository's default branch, as `<repo>:<path>`, while it has no pull request (A11-452); see `ViewEntry`. Unset until read, and when the worktree cannot be read; empty when it was read and holds no commit (A11-533). */
  committedFiles?: readonly string[];
  /**
   * The conflict rounds the board started on each pull request, by URL (A11-374). A conflict round answers no review, so it is not one of the board's own rounds (`rounds`) and the cap does not count it; this count is what the 4th
   * and later round of a pull request names the pull requests it keeps colliding with. Carried to the next round.
   */
  conflictRounds?: Readonly<Record<string, number>>;
  /** The commit each pull request's base was at when its last conflict round was started, by URL (A11-374): a conflict at the same base is the worker's own failure to resolve it, and counts toward the cap. Carried to the next round. */
  conflictBase?: Readonly<Record<string, string>>;
  /**
   * The paths each step section of its plan lists, by step number (A11-175), read with {@link paths} and only when a section lists any. A run on step N holds step N's, not the whole plan's
   * (`footprintOf`); a step whose section lists none is not in it. Carried to the run queued for the next step.
   */
  stepPaths?: Readonly<Record<string, readonly string[]>>;
  /**
   * Why its plan could not be downloaded on the last pass (A11-125): the run is held, and the board asks again on every pass. Set by
   * `recordPathsFailure`, and cleared once the plan is read.
   */
  pathsFailure?: string;
  /** When the board asks for the plan again after `pathsFailure` (the pool's clock, A11-364). Set and cleared with it. */
  pathsRetryAt?: number;
}>;
