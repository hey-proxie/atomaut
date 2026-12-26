/**
 * library: a path as git records it, with its links followed, whether or not the folder is still there (HEY-84)
 */
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** `path` with the links of its existing part followed, so that a folder that is gone still compares equal to where git registered it. */
export function realLocation(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(realLocation(parent), basename(path));
}
