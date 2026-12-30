/**
 * The symlinks a review tree's `node_modules` is made of: the links are read (`linkTarget`, `isPointingIntoPackages`) and made (`relink`, `ensureRealDirectory`) and
 * removed (`unlinkIfLink`) through the same `fs` seam, and `PNPM_STORE` names the store an install lays its links into.
 */

import { dirname, resolve } from "node:path";

import type { LinkFs } from "../../index.types.ts";
import type { LinkSearch } from "./tree-symlinks.types.ts";

/** pnpm's store, `.bin`'s own referent: its shims compute `basedir` from `$0` without following the symlink, so a linked `.bin` without it points at nothing (#3728). */
export const PNPM_STORE = ".pnpm";

/** How many links {@link isPointingIntoPackages} follows: a review tree's link to the primary's link to its `packages/` is two. */
const LINK_HOPS = 4;

/** Whether `entry` of a clone's `node_modules` is linked into a tree: every one but the dot-entries, `.bin` and {@link PNPM_STORE} excepted. */
export function isLinkableEntry(entry: string): boolean {
  if (entry === ".bin" || entry === PNPM_STORE) return true;
  return !entry.startsWith(".");
}

/**
 * Make `link` a symlink to `target`: nothing when it already is one, a replacement for anything else. Only ever called with a
 * `link` under a review tree's own `node_modules`, so the `rmSync` never reaches the primary (it removes a symlink, not what it names).
 *
 * @param fs the filesystem the links are made through
 * @param target what the link points at
 * @param link the link to make
 */
export function relink(fs: LinkFs, target: string, link: string) {
  const found = fs.lstatSync(link, { throwIfNoEntry: false });
  if (found?.isSymbolicLink() && fs.readlinkSync(link) === target) return;
  if (found !== undefined) fs.rmSync(link, { recursive: true, force: true });
  fs.symlinkSync(target, link);
}

/**
 * Does `link` lead, by symlinks alone, into one of `packagesDirs`: a workspace package rather than a third-party dependency?
 *
 * @param fs the filesystem the links are read through
 * @param link the link to follow
 * @param packagesDirectories where a workspace link leads
 */
export function isPointingIntoPackages(fs: LinkFs, link: string, packagesDirectories: string[]): boolean {
  return isPointingIntoPackagesWithin(fs, { link, packagesDirectories, hops: LINK_HOPS });
}

/**
 * {@link isPointingIntoPackages} with at most `search.hops` links to follow, over `fs`.
 * @param fs the filesystem the links are read through
 * @param search the link to follow, where workspace links lead, and how many links may still be followed
 */
function isPointingIntoPackagesWithin(fs: LinkFs, search: LinkSearch): boolean {
  const target = linkTarget(fs, search.link);
  if (target === null || search.packagesDirectories.some((directory) => target.startsWith(`${directory}/`))) return target !== null;
  return search.hops > 1 && isPointingIntoPackagesWithin(fs, { ...search, link: target, hops: search.hops - 1 });
}

/**
 * Where the symlink `link` points, absolute (`readlink` is relative to the link's own directory, and the primary's workspace links are); `null` when it is not one.
 *
 * @param fs the filesystem the links are read through
 * @param link the link to read
 */
export function linkTarget(fs: LinkFs, link: string): string | null {
  const found = fs.lstatSync(link, { throwIfNoEntry: false });
  return found?.isSymbolicLink() ? resolve(dirname(link), fs.readlinkSync(link)) : null;
}

/**
 * A real directory at `directory`, never a link to somebody else's: a write into a symlinked `node_modules` lands in the PRIMARY (#2181).
 *
 * @param fs the filesystem the directory is made through
 * @param directory the path to make a real directory of its own
 */
export function ensureRealDirectory(fs: LinkFs, directory: string) {
  unlinkIfLink(fs, directory);
  fs.mkdirSync(directory, { recursive: true });
}

/**
 * Remove `path` when it is a symlink, which never touches what it names.
 *
 * @param fs the filesystem the link is removed through
 * @param path the path to remove if it is a link
 */
export function unlinkIfLink(fs: LinkFs, path: string): void {
  if (fs.lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) fs.rmSync(path, { force: true });
}

