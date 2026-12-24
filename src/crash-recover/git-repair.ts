/**
 * The git part of a crash recovery: the tracked files a crash truncated are restored from HEAD, and the empty git files it left are moved aside and refetched.
 */

import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { basename, join } from "node:path";

export type Git = (cwd: string, args: string[]) => { ok: boolean; out: string };

export type GitRepair = { checkout: string; moved: number; fetched: boolean; fsck: "clean" | "failed" | "skipped" };

const OBJECT_DIR = /^[0-9a-f]{2}$/;
const WORKTREE_META = ["HEAD", "gitdir", "commondir"];

/**
 * Restore each truncated file from HEAD. A file that is 0 bytes holds no edit to lose, so `checkout HEAD --` is safe here and only here.
 * @param checkout the git folder whose files are restored
 * @param git the git runner for that folder
 */
export function restoreTruncated(checkout: string, git: Git): string[] {
  const restored: string[] = [];
  for (const path of truncatedTracked(checkout, git)) {
    if (git(checkout, ["checkout", "HEAD", "--", path]).ok) restored.push(path);
  }
  return restored;
}

/**
 * @returns the tracked paths that are 0 bytes on disk and non-empty at HEAD, which is the signature of a write the crash cut short.
 * @param checkout the git folder to list
 * @param git the git runner for that folder
 */
export function truncatedTracked(checkout: string, git: Git): string[] {
  const listed = git(checkout, ["ls-files", "-z"]);
  if (!listed.ok) return [];
  return listed.out.split("\0").filter(Boolean).filter((path) => isEmptyFile(join(checkout, path)) && headSize(checkout, path, git) > 0);
}

function headSize(checkout: string, path: string, git: Git): number {
  const size = git(checkout, ["cat-file", "-s", `HEAD:${path}`]);
  return size.ok ? Number(size.out.trim()) || 0 : 0;
}

function isEmptyFile(path: string): boolean {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && stat.size === 0;
  } catch {
    return false;
  }
}

/**
 * Move the empty files aside, refetch what they held (`--refetch`: a plain fetch negotiates "I have it" for a commit whose blob is gone and transfers nothing), and read the connectivity back. Skips a checkout with no `.git` directory (a linked worktree has a file).
 * @param checkout the git folder to repair: its `git` runner, and the `aside` folder its empty files go into
 * @param checkout.checkout the git folder to repair
 * @param checkout.git the git runner for that folder
 * @param checkout.aside the folder the empty files are moved into, which holds a folder named for the checkout
 */
export function repairGit({ checkout, git, aside }: { checkout: string; git: Git; aside: string }): GitRepair {
  const gitDir = join(checkout, ".git");
  if (!existsSync(gitDir) || !lstatSync(gitDir).isDirectory()) return { checkout, moved: 0, fetched: false, fsck: "skipped" };
  const files = emptyGitFiles(gitDir);
  if (files.length === 0) return { checkout, moved: 0, fetched: false, fsck: "skipped" };
  moveAside({ gitDir, files, aside: join(aside, basename(checkout)) });
  const fetched = git(checkout, ["fetch", "--quiet", "--refetch", "--tags", "--force", "origin"]).ok;
  const fsck = git(checkout, ["fsck", "--connectivity-only", "--no-progress"]).ok ? "clean" : "failed";
  return { checkout, moved: files.length, fetched, fsck };
}

/**
 * Move (never delete) each empty git file into `aside`, named by its path under `.git` with `/` as `~`, so the chairman can see what the crash took.
 * @param gitDir the `.git` folder the files are moved from, with the `files` and the `aside` folder they go to
 * @param gitDir.gitDir the `.git` folder the files are under
 * @param gitDir.files the empty files to move
 * @param gitDir.aside the folder they are moved into
 */
export function moveAside({ gitDir, files, aside }: { gitDir: string; files: string[]; aside: string }): string[] {
  mkdirSync(aside, { recursive: true });
  return files.map((file) => {
    const target = join(aside, file.slice(gitDir.length + 1).replaceAll("/", "~"));
    renameSync(file, target);
    return target;
  });
}

/**
 * Empty object files, refs, FETCH_HEAD and linked-worktree metadata under a `.git` directory. `.keep` markers and the rest of `.git` are legitimately empty and left alone.
 * @param gitDir the `.git` directory to scan
 */
export function emptyGitFiles(gitDir: string): string[] {
  const objects = readdirSync(gitDir.concat("/objects")).filter((name) => OBJECT_DIR.test(name) || name === "pack").flatMap((name) => walkEmpty(join(gitDir, "objects", name), (file) => !file.endsWith(".keep")));
  const refs = walkEmpty(join(gitDir, "refs"));
  const fetchHead = isEmptyFile(join(gitDir, "FETCH_HEAD")) ? [join(gitDir, "FETCH_HEAD")] : [];
  const worktrees = existsSync(join(gitDir, "worktrees")) ? walkEmpty(join(gitDir, "worktrees"), (name) => WORKTREE_META.includes(name)) : [];
  return [...objects, ...refs, ...fetchHead, ...worktrees];
}

function walkEmpty(dir: string, accept: (name: string) => boolean = () => true): string[] {
  return readEntries(dir).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return walkEmpty(path, accept);
    return entry.isFile() && accept(entry.name) && isEmptyFile(path) ? [path] : [];
  });
}

function readEntries(dir: string): import("node:fs").Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
