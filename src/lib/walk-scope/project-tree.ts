/** The checkout a declared scope is relative to: its git directories, and which paths of a call are reads of it. */
import type * as fsModule from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { projectRootOrRefuse } from "../state-files/settings-root.ts";
import { isFileUrl } from "./call-arguments.ts";
import { fsOriginals, unbounded } from "./observer-state.ts";

const require = createRequire(import.meta.url);
/** Loaded through `require`, so it is the object whose functions the observer replaces, not an ES module's frozen view of it. */
const fs: typeof fsModule = require("node:fs");

/** The project's checkout, which every declared scope is relative to: the toolchain's copy would fix it at its own install directory, which is not the project once installed. A count of directories up from `src/lib` reaches the home directory in this repository, and comparisons are against real paths, since on macOS `/tmp` is a link to `/private/tmp`. */
export const REPO_ROOT = fs.realpathSync.native(projectRootOrRefuse(HOME_CHECKOUT, "walk-scope's REPO_ROOT (the project tree a declared scope is relative to)"));

/** Captured before the observer wraps them, so its own lookups are never counted as the guard's reads; a second copy takes the first copy's. */
const originals = fsOriginals();
const realpathOriginal = originals.realpath;
const existsOriginal = originals.exists;
const statOriginal = originals.stat;
const readFileOriginal = originals.readFile;

const isInside = (path: string, directory: string) => {
  const relativePath = relative(directory, path);
  return relativePath === "" || (relativePath !== ".." && !relativePath.startsWith("../") && !isAbsolute(relativePath));
};

/**
 * This checkout's git directories: `.git`, or in a worktree (where `.git` is a file naming its gitdir) that directory and the common one behind it, and only `.git` when the tree was exported without one. A worktree's index lives outside the worktree, so a check of "inside REPO_ROOT" alone would call a read of it a read of somewhere else.
 * @param root the checkout whose git directories are wanted
 */
function gitDirectoriesOf(root: string) {
  const dotGit = join(root, ".git");
  if (!existsOriginal(dotGit)) return [dotGit];
  const pointer = statOriginal(dotGit).isDirectory() ? null
    : /^gitdir:\s*(.+)$/m.exec(readFileOriginal(dotGit, "utf8"))?.[1]?.trim();
  const gitDirectory = pointer ? resolve(root, pointer) : dotGit;
  const commonFile = join(gitDirectory, "commondir");
  const common = existsOriginal(commonFile) ? resolve(gitDirectory, readFileOriginal(commonFile, "utf8").trim()) : gitDirectory;
  return [...new Set([dotGit, gitDirectory, common].map(realOf))];
}

/**
 * The real path of `absolute`, through its longest prefix that exists -- a file not yet created still has one.
 * @param absolute the path to resolve
 */
function realOf(absolute: string) {
  const rest = [];
  let head = absolute;
  for (; !existsOriginal(head); head = dirname(head)) {
    if (dirname(head) === head) return absolute;
    rest.push(basename(head));
  }
  return join(realpathOriginal(head), ...rest.toReversed());
}

const GIT_DIRECTORIES = gitDirectoriesOf(REPO_ROOT);

export const baseOf = (cwd: unknown): string => resolve(process.cwd(),
  cwd instanceof URL ? fileURLToPath(cwd) : (typeof cwd === "string" ? cwd : "."));

/**
 * A read's repo-relative path ("" is the root), a whole-repository marker, or null when it is no read of the tree at all. Third-party `node_modules` is no population: `pnpm-lock.yaml` decides it, and a change to that is a broad diff that runs every guard before any narrowing. A workspace link is not excluded, since `realOf` has already turned `node_modules/@a11ign/judge` into `packages/judge`.
 * Under `runs/`, which is gitignored, nothing is a changed file, so counting it would make a verdict depend on whether a machine has a corpus.
 * @param target the path, URL or descriptor the call was given
 * @param base the directory a relative path resolves from
 */
export function repositoryPath(target: unknown, base: string) {
  let absolute = absoluteOf(target, base);
  if (absolute === null) return null;
  if (!isInside(absolute, REPO_ROOT) || absolute.split(sep).includes("node_modules")) absolute = realOf(absolute);
  if (GIT_DIRECTORIES.some((directory) => isInside(absolute, directory))) return unbounded("read inside the git directory");
  if (!isInside(absolute, REPO_ROOT)) return null;
  const relativePath = relative(REPO_ROOT, absolute);
  if (relativePath === "runs" || relativePath.startsWith(`runs${sep}`) || relativePath.split(sep).includes("node_modules")) return null;
  return relativePath;
}

/**
 * A `node:` specifier names a builtin, never a file: resolved against the working directory, a stack frame's `node:internal/...` name landed inside the repository under `rstest --coverage`. It is checked before `fileURLToPath`, which throws on a `node:` URL, and a file descriptor is null since its open was already recorded.
 * @param target the path, URL or descriptor a call was given
 * @param base the directory a relative path resolves from
 * @returns an absolute path, or null for a descriptor
 */
function absoluteOf(target: unknown, base: string): string | null {
  let path = target;
  const nodeSpecifier = (typeof path === "string" && path.startsWith("node:")) || (path instanceof URL && path.protocol === "node:");
  if (nodeSpecifier) return null;
  if (isFileUrl(path)) path = fileURLToPath(path);
  if (typeof path !== "string" && !Buffer.isBuffer(path)) return null;
  return resolve(base, String(path));
}

/**
 * Does `value`, read as a path from `where`, name this checkout or its git directories?
 * @param value the path, or a `file:` URL, as git was given it
 * @param where the directory it is read from
 */
export function pointsHere(value: string, where: string) {
  if (value === "") return false;
  const path = /^file:\/\//.test(value) && URL.canParse(value) ? fileURLToPath(value) : value;
  const absolute = realOf(resolve(where, path));
  return isInside(absolute, REPO_ROOT) || GIT_DIRECTORIES.some((directory) => isInside(absolute, directory));
}
