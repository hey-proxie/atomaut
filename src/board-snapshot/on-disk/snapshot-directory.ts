/**
 * Where board snapshots go: the common checkout of the project, read from git's files so that no command runs.
 */

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { HOME_CHECKOUT } from "../../project/project-config.ts";
import type { GitFs } from "./snapshot-directory.types.ts";

/**
 * #1352: the filesystem reads `commonGitDirectoryOf` and `primaryLaunchRefusal` make, injectable so a test drives them with the shapes git writes. No spawn: git's worktree files are plain text, and reading them keeps this module free of every command, not only `gh`.
 */
export const LIVE_FS: GitFs = {
  exists: existsSync,
  isDirectory: (path) => lstatSync(path).isDirectory(),
  read: (path) => readFileSync(path, "utf8"),
};

/**
 * Snapshots go in the common checkout's directory, not each worktree's, so removing a worktree takes none of them; a plain clone, such as CI's, uses its own root.
 * With no `.git` found, the checkout root itself.
 * @param root the checkout's directory
 * @param fs the filesystem reads, live unless a test passes its own
 */
export function snapshotDirectoryFor(root: string, fs: GitFs = LIVE_FS): string {
  const common = commonGitDirectoryOf(root, fs);
  return join(common === null ? root : dirname(common), "runs", "board-snapshots");
}

/**
 * The common git directory, read from the `.git` directory or from a linked worktree's `gitdir` file, so no command runs.
 * It is the same answer from every worktree of one repository, as `git rev-parse --git-common-dir` gives.
 * @param root the checkout's directory
 * @param fs the filesystem reads, live unless a test passes its own
 */
export function commonGitDirectoryOf(root: string, fs: GitFs = LIVE_FS): string | null {
  const dotGit = join(root, ".git");
  if (!fs.exists(dotGit)) return null;
  if (fs.isDirectory(dotGit)) return dotGit;
  const match = /^gitdir:\s*(.+)$/m.exec(fs.read(dotGit));
  if (!match) return null;
  const gitDirectory = resolve(root, match[1].trim());
  const commondir = join(gitDirectory, "commondir");
  return fs.exists(commondir) ? resolve(gitDirectory, fs.read(commondir).trim()) : gitDirectory;
}

/** Resolved once, from the PROJECT's checkout (`HOME_CHECKOUT`) -- never from the directory a caller happened to launch in. */
export const SNAPSHOT_DIR = snapshotDirectoryFor(HOME_CHECKOUT);
