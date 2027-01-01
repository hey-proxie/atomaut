// @ts-check
/**
 * A repository's `.atomaut/` read from git, at `origin`'s default branch as last fetched. A checkout's own files are never read, so a pull request cannot rewrite the guidance it is judged by.
 */
import { execFile } from "node:child_process";
import { access, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { attemptAsync } from "../../lib/attempt.ts";
import { baseFrom, ORIGIN_HEAD_ARGS } from "../../lib/git/diff-base.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { GuidanceFile, GuidanceSource } from "./guidance.types.ts";

/** The folder of a repository that holds its guidance. */
export const GUIDANCE_FOLDER = ".atomaut";

const GIT_TIMEOUT_MS = 10_000;

/** The most a file may hold and still be read: far over the most a brief takes of it. */
const MOST_FILE_BYTES = 1_000_000;

const runAsync = promisify(execFile);

/**
 * The guidance of the checkout at `clone`, or null when it has none: no repository there, no default branch of `origin`, or no `.atomaut/` on it.
 * @param clone the checkout's path
 */
export async function guidanceSourceOf(clone: string): Promise<GuidanceSource | null> {
  if (!await isCheckout(clone)) return null;
  const branch = await defaultBranchOf(clone);
  const files = await filesOf(clone, branch);
  return files.length === 0 ? null : sourceOf(clone, branch, files);
}

/** Whether git has something to read at `clone`: a repository's `HEAD`, or the `.git` file of a linked worktree. */
async function isCheckout(clone: string): Promise<boolean> {
  const dotGit = join(clone, ".git");
  const found = await attemptAsync(async () => {
    const held = await stat(dotGit);
    if (!held.isFile()) await access(join(dotGit, "HEAD"));
  });
  return found.ok;
}

async function defaultBranchOf(clone: string): Promise<string> {
  const head = await attemptAsync(() => git(clone, ORIGIN_HEAD_ARGS));
  return baseFrom(null, head.ok ? head.value : null);
}

/** The files of the guidance folder of `clone` on `branch`; none when the branch is not there. */
async function filesOf(clone: string, branch: string): Promise<GuidanceFile[]> {
  const listed = await attemptAsync(() => git(clone, ["ls-tree", "-r", "--long", "-z", "--full-tree", `refs/remotes/${branch}`, "--", GUIDANCE_FOLDER]));
  return listed.ok ? listed.value.split("\0").filter((line) => line !== "").map((line) => fileOf(line)) : [];
}

/**
 * One `line` of `ls-tree -r --long -z`: mode, type, object and size, a tab, then the path. PURE.
 */
function fileOf(line: string): GuidanceFile {
  const [facts, path] = line.split("\t", 2);
  return { path, bytes: Number(facts.trim().split(/\s+/).at(-1)) };
}

function sourceOf(clone: string, branch: string, files: readonly GuidanceFile[]): GuidanceSource {
  const objectOf = (path: string): string => `refs/remotes/${branch}:${path}`;
  return { ref: branch, files, read: (path) => readFile(clone, objectOf(path), files.find((file) => file.path === path)?.bytes ?? 0), exists: (path) => isHeld(clone, objectOf(path)) };
}

/** The text of `object` in `clone`, refused when its `bytes` are over the most that is read. */
async function readFile(clone: string, object: string, bytes: number): Promise<string> {
  if (bytes > MOST_FILE_BYTES) throw new Error(`it is over ${MOST_FILE_BYTES} bytes`);
  return git(clone, ["cat-file", "blob", object]);
}

/** Whether `clone` holds `object`. */
async function isHeld(clone: string, object: string): Promise<boolean> {
  const found = await attemptAsync(() => git(clone, ["cat-file", "-e", object]));
  return found.ok;
}

async function git(clone: string, commandArguments: readonly string[]): Promise<string> {
  const { stdout } = await runAsync("git", ["-C", clone, ...commandArguments], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: 2 * MOST_FILE_BYTES, env: sandboxGitEnvironment() });
  return stdout;
}
