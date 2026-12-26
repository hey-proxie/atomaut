/** The folder the setup ran in, and what it returned. */
export type Template<T> = { root: string; built: T };

/** Folders are resolved ones (macOS's `/var` is a symlink, and git writes the resolved path). Only git's plain-text files hold a path: its objects are compressed and never match. */
export type Move = { from: string; to: string };

/** The setup that makes the repository inside the folder it is given, and returns what a test needs to name it. */
export type BuildRepository<T> = (root: string) => T;

/** Gives a test its own copy of the repository, named with `copyPrefix` when the caller gives one. */
export type CopyOfRepository<T> = (copyPrefix?: string) => T;
