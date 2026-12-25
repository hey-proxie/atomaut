// @ts-check
import type { RepositoryPathEntry } from "./code-host-repository-path.types.ts";

/**
 * One path of a repository as the code host reads it (code host contract 4.5, A11-505): a file's text, a directory's listing, or why there is neither.
 *
 * A TYPE FILE, with one constant and the order of a listing. `atomaut mcp`'s `repo_file` answers a person with it, through the board's `/api/repo-file` route, so a file of a repository the board works in is read as the workers'
 * GitHub identity, never over ssh. A read names its repository (`owner/name`), its path (empty for the root) and its ref (null for the host's default branch). A file whose bytes are not text, and a file over
 * {@link REPO_FILE_MAX_BYTES}, are named with their size and never answered as text. `missing` is the host's own "there is no such repository, path or ref"; a read the plugin could not make is null, never `missing`.
 */

/** The largest file a read downloads, in bytes (10 MiB): a larger one answers `too-large` and is not fetched. `repo_file` shows at most 200 KB of a file per call anyway. */
export const REPO_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** The order a directory's entries are listed in: the `first` entry before the `second` when it is a directory and the other is not, else by name. PURE. */
export const entryOrder = (first: RepositoryPathEntry, second: RepositoryPathEntry): number =>
  Number(second.type === "dir") - Number(first.type === "dir") || first.name.localeCompare(second.name, "en");
