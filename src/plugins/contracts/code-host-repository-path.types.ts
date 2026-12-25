/** Types of code-host-repository-path. */

/** Where a read was made: the repository (`owner/name`), the path in it (empty for the root), and the ref (null for the host's default branch). */
export type RepositoryPathAt = Readonly<{ repository: string; path: string; ref: string | null }>;

/** One entry of a directory: its name, its path from the repository's root, what it is, and its size in bytes (0 for a directory or a submodule). */
export type RepositoryPathEntry = Readonly<{ name: string; path: string; type: "file" | "dir" | "symlink" | "submodule"; size: number }>;

/**
 * What one path of a repository holds: a UTF-8 text `file` with its blob's `sha` and its `text`; a `binary` file (its bytes hold a NUL or are not UTF-8), named but never answered; a `directory`'s entries, directories first and then by
 * name; `missing` when the host says there is no such repository, path or ref; or `too-large`, a file over {@link REPO_FILE_MAX_BYTES} that was not downloaded.
 */
export type RepositoryPathRead =
  | (RepositoryPathAt & Readonly<{ kind: "file"; sha: string; size: number; text: string }>)
  | (RepositoryPathAt & Readonly<{ kind: "binary"; sha: string; size: number }>)
  | (RepositoryPathAt & Readonly<{ kind: "directory"; entries: readonly RepositoryPathEntry[] }>)
  | (RepositoryPathAt & Readonly<{ kind: "missing" }>)
  | (RepositoryPathAt & Readonly<{ kind: "too-large"; sha: string; size: number }>);
