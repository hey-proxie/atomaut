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

async function git(clone: string, commandArguments: readonly string[]): Promise<string> {
  const { stdout } = await runAsync("git", ["-C", clone, ...commandArguments], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: 2 * MOST_FILE_BYTES, env: sandboxGitEnvironment() });
  return stdout;
}

/** One line of `ls-tree -r --long -z`: mode, type, object and size, a tab, then the path. PURE. */
function fileOf(line: string): GuidanceFile {
  const [facts, path] = line.split("\t", 2);
  return { path, bytes: Number(facts.trim().split(/\s+/).at(-1)) };
}

/** Whether git has something to read at `clone`: a repository's `HEAD`, or the `.git` file of a linked worktree. */
async function isCheckout(clone: string): Promise<boolean> {
  const dotGit = join(clone, ".git");
  const found = await attemptAsync(async () => (await stat(dotGit)).isFile() || access(join(dotGit, "HEAD")).then(() => true));
  return found.ok;
}

/**
 * The guidance of the checkout at `clone`, or null when it has none: no repository there, no default branch of `origin`, or no `.atomaut/` on it.
 * @param clone the checkout's path
 */
export async function guidanceSourceOf(clone: string): Promise<GuidanceSource | null> {
  if (!await isCheckout(clone)) return null;
  const head = await attemptAsync(() => git(clone, ORIGIN_HEAD_ARGS));
  const branch = baseFrom(null, head.ok ? head.value : null);
  const listed = await attemptAsync(() => git(clone, ["ls-tree", "-r", "--long", "-z", "--full-tree", `refs/remotes/${branch}`, "--", GUIDANCE_FOLDER]));
  const files = listed.ok ? listed.value.split("\0").filter((line) => line !== "").map(fileOf) : [];
  if (files.length === 0) return null;
  return {
    ref: branch,
    files,
    read: async (path) => {
      if ((files.find((file) => file.path === path)?.bytes ?? 0) > MOST_FILE_BYTES) throw new Error(`it is over ${MOST_FILE_BYTES} bytes`);
      return git(clone, ["cat-file", "blob", `refs/remotes/${branch}:${path}`]);
    },
    exists: async (path) => (await attemptAsync(() => git(clone, ["cat-file", "-e", `refs/remotes/${branch}:${path}`]))).ok,
  };
}
