/**
 * A tree a clean-up renamed aside before removing it: the name the board's sweep gives one, and the one change of mode its removal may need. It imports nothing of ticket mode, because `prune-tmp` reads it and stays light.
 * @module
 */
import { chmodSync, lstatSync } from "node:fs";
import { basename } from "node:path";

/** The name the board's sweep renames a directory to before its removal starts. */
export const BOARD_SET_ASIDE_PREFIX = ".org-sweep-";

const OWNER_ALL = 0o700;

/** Whether `path` is a real directory the board's sweep set aside. A file or a symlink of that name is not: the board sets only directories aside. */
export function isSetAsideByBoard(path: string): boolean {
  return basename(path).startsWith(BOARD_SET_ASIDE_PREFIX) && isRealDirectory(path);
}

function isRealDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Give the directory at `path` its owner's permissions, so that it can be listed and emptied: only a real directory (never through a symlink, which `chmod` would follow) that `uid` owns and that lacks one of them.
 * Anything else is left as it is, and its removal fails as it would have. For a set-aside entry alone.
 */
export function openOwnDirectory(path: string, uid: number): void {
  const status = lstatSync(path);
  const isOwnDirectory = status.isDirectory() && status.uid === uid;
  if (isOwnDirectory && (status.mode & OWNER_ALL) !== OWNER_ALL) chmodSync(path, status.mode | OWNER_ALL);
}
