// @ts-check
/**
 * A repository's `.atomaut/` read from git, at `origin`'s default branch as last fetched. A checkout's own files are never read, so a pull request cannot rewrite the guidance it is judged by.
 */
import { execFile } from "node:child_process";
import { access, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { baseFrom, ORIGIN_HEAD_ARGS } from "../../lib/git/diff-base.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { GuidanceFile, GuidanceRequest, GuidanceSource } from "./guidance.types.ts";

/** The folder of a repository that holds its guidance. */
export const GUIDANCE_FOLDER = ".atomaut";

const GIT_TIMEOUT_MS = 10_000;

/** The most a file may hold and still be read: far over the most a brief takes of it. */
const MOST_FILE_BYTES = 1_000_000;

/** The mode git gives a symbolic link, whose blob is the path it points to and not a text. */
const SYMLINK_MODE = "120000";

const GITHUB_ORIGIN = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/;

const runAsync = promisify(execFile);

/**
 * The guidance of the checkout at `clone`, or null when it has none: no repository there, no default branch of `origin`, or no `.atomaut/` on it.
 * @param clone the checkout's path
 * @param log says that a branch that is there could not be listed
 */
export async function guidanceSourceOf(clone: string, log: GuidanceRequest["log"]): Promise<GuidanceSource | null> {
  if (!await isCheckout(clone)) return null;
  const branch = await defaultBranchOf(clone);
  const files = await filesOf(clone, branch, log);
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

/** The files of the guidance folder of `clone` on `branch`; none when the branch is not there, which is not worth a line, or when git fails, which `log` is told. */
async function filesOf(clone: string, branch: string, log: GuidanceRequest["log"]): Promise<GuidanceFile[]> {
  const listed = await attemptAsync(() => git(clone, ["ls-tree", "-r", "--long", "-z", "--full-tree", `refs/remotes/${branch}`, "--", GUIDANCE_FOLDER]));
  if (listed.ok) return listed.value.split("\0").filter((line) => line !== "").map((line) => fileOf(line));
  const why = messageOf(listed.error);
  if (!why.includes("Not a valid object name")) log(`the guidance of ${clone} is left out of the brief: ${why}`);
  return [];
}

/**
 * One `line` of `ls-tree -r --long -z`: mode, type, object and size, a tab, then the path. PURE.
 */
function fileOf(line: string): GuidanceFile {
  const [facts, path] = line.split("\t", 2);
  const words = facts.trim().split(/\s+/, 4);
  return { path, bytes: Number(words.at(-1)), ...(words[0] === SYMLINK_MODE && { isLink: true }) };
}

function sourceOf(clone: string, branch: string, files: readonly GuidanceFile[]): GuidanceSource {
  const objectOf = (path: string): string => `refs/remotes/${branch}:${path}`;
  return { ref: branch, files, read: (path) => readFile(clone, objectOf(path), files.find((file) => file.path === path)), exists: (path) => isHeld(clone, objectOf(path)), addressOf: (path) => fileAddressOf(clone, branch, path) };
}

/**
 * The web address of the file `path` of the checkout at `clone`, on the branch `ref`, when its `origin` is on GitHub; else undefined.
 * @param clone the checkout's path
 * @param ref the remote branch, such as `origin/main`
 * @param path the file's path from the root
 */
async function fileAddressOf(clone: string, ref: string, path: string): Promise<string | undefined> {
  const origin = await attemptAsync(() => git(clone, ["config", "--get", "remote.origin.url"]));
  const slug = origin.ok ? GITHUB_ORIGIN.exec(origin.value.trim())?.[1] : undefined;
  return slug === undefined ? undefined : `https://github.com/${slug}/blob/${ref.slice(ref.indexOf("/") + 1)}/${path}`;
}

/** The text of `object` in `clone`, unless its `file` is refused. */
async function readFile(clone: string, object: string, file: GuidanceFile | undefined): Promise<string> {
  refuseUnread(file);
  return git(clone, ["cat-file", "blob", object]);
}

/**
 * Refuses a symbolic link, and a file over the most that is read.
 * @param file the file as it is listed
 */
export function refuseUnread(file: GuidanceFile | undefined): void {
  if (file?.isLink === true) throw new Error("it is a symbolic link");
  if ((file?.bytes ?? 0) > MOST_FILE_BYTES) throw new Error(`it is over ${MOST_FILE_BYTES} bytes`);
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
