/**
 * Whether a path, or the glob it holds, is a folder a search may not start at (HEY-482). Paths are compared as written and as the disk resolves them, on both sides, since a moved folder
 * leaves a link at its old path (ADR 0025).
 *
 * @module
 */
import { realpathSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, relative, sep } from "node:path";
import { DATA_FOLDERS } from "./data-folders.ts";
import type { SearchHost } from "./wide-search.types.ts";

const GLOB = /[*?[{]/;
const EVERY_CHILD: ReadonlySet<string> = new Set(["*", "**"]);

const resolvedByDisk = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

/**
 * The folder a search of the absolute `path` would read too much of on `host`, or undefined. A glob is judged by the folder before its first one: a last part with an extension names files; `*`
 * stands for every child of that folder; and a partial glob is a set of siblings only directly in a folder of clones, worktrees or tickets.
 */
export function wideFolder(path: string, host: SearchHost): string | undefined {
  const parts = path.split(sep);
  const first = parts.findIndex((part) => GLOB.test(part));
  if (first === -1) return isGuarded(path, host) ? path : undefined;
  const before = parts.slice(0, first).join(sep) || sep;
  if (extname(parts.at(-1) ?? "") !== "") return undefined;
  const isWide = EVERY_CHILD.has(parts[first]) ? isGuarded(before, host) : isAmong(before, host.roots.siblings, host);
  return isWide ? path : undefined;
}

/** Whether `path` is a guarded folder of `host` or above one, or the top of a data folder. */
export function isGuarded(path: string, host: SearchHost): boolean {
  const guarded = host.roots.guarded.flatMap((folder) => forms(folder, host));
  return forms(path, host).some((form) => guarded.some((folder) => isWithin(form, folder))) || isDataFolder(path, host);
}

/** `path` as written and as the disk resolves it, by the `real` of the host or by the disk itself. */
function forms(path: string, { real = resolvedByDisk }: SearchHost): string[] {
  return [...new Set([path, real(path)])];
}

/** Whether `inner` is `outer` or under it. */
function isWithin(outer: string, inner: string): boolean {
  const from = relative(outer, inner);
  return from !== ".." && !from.startsWith(`..${sep}`) && !isAbsolute(from);
}

/** Whether `path` is `results/` or `captures/` directly in a clone of `host` or in a ticket's worktree (`<worktreeRoot>/<ticket>/<repository>`). */
function isDataFolder(path: string, host: SearchHost): boolean {
  if (!DATA_FOLDERS.includes(basename(path))) return false;
  const repository = dirname(path);
  const { clones, worktreeRoot } = host.roots;
  return isAmong(repository, clones, host) || (worktreeRoot !== undefined && isAmong(dirname(dirname(repository)), [worktreeRoot], host));
}

/** Whether `path` is one of `folders`, in any of the forms `host` gives either. */
function isAmong(path: string, folders: readonly string[], host: SearchHost): boolean {
  const written = new Set(folders.flatMap((folder) => forms(folder, host)));
  return forms(path, host).some((form) => written.has(form));
}

export const hasGlob = (text: string): boolean => GLOB.test(text);
