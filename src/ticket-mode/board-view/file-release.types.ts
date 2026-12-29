/** What a run gave up of its files while it waits, as the queue records it (HEY-595). Types only. */

/** A path the run gave up and another run now holds, with that run and its pull request's number. */
export type OutPath = Readonly<{ path: string; key: string; pull?: string }>;

/** Lists paths as a card names them, cut short when there are many. */
export type NamePaths = (paths: readonly string[]) => string;

/**
 * The board's last read of an idle run's files, and what it gave up on it. `at` and `idleSince` stamp the working note it was read for. `unmerged` is every file it still has unmerged, as `<repo>:<path>`, and is absent when the
 * read failed (`why`). `released` is set only when the run gave its other paths up: the hold is then `unmerged` alone. `out` is set instead once the run is no longer idle in that wait: those paths are held by others.
 */
export type FileRelease = Readonly<{
  at: number;
  idleSince: number;
  readAt: number;
  /** The states of the run's pull requests and whether it waited on outside work when it was read, so a change since reads it again. */
  pulls: string;
  unmerged?: readonly string[];
  released?: readonly string[];
  why?: string;
  out?: readonly OutPath[];
  /** A mark may be on disk that no release or `out` path accounts for, as a board stopped mid-read leaves it: forgetting the record rewrites it. */
  marked?: boolean;
}>;
