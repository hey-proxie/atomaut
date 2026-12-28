/**
 * Test support: git's answers for a project whose tracked files are its files on disk and which has no commit, as `git init` and `git add -A` leave one, with no program started.
 */
import { readdirSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";

import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

/**
 * Answers `git ls-files` and `git ls-tree` in `project`, and nothing else.
 * @param project the project's checkout
 */
export function trackedProjectStandIn(project: string): StandIn {
  const root = realpathSync(project);
  return ({ file, args, cwd }) => {
    if (file !== "git" || realpathSync(cwd) !== root) return undefined;
    if (args[0] === "ls-tree") return { status: 128, stderr: `fatal: Not a valid object name ${args[1]}\n` };
    return args[0] === "ls-files" ? { stdout: listed(root, args.slice(1).filter((word) => word !== "--")) } : undefined;
  };
}

/**
 * The files under `root` that `paths` name, one a line, as `git ls-files` prints them; no path names every file.
 * @param root the project's checkout
 * @param paths the folders or files asked about
 */
function listed(root: string, paths: readonly string[]): string {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));
  const asked = files.filter((path) => paths.length === 0 || paths.some((wanted) => isWithin(path, wanted)));
  return asked.toSorted((a, b) => (a < b ? -1 : Number(a > b))).map((path) => `${path}\n`).join("");
}

const isWithin = (path: string, wanted: string): boolean => path === wanted || path.startsWith(`${wanted.replace(/\/$/, "")}/`);
