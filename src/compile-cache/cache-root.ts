// @ts-check
/**
 * Which folder is the shared compile cache, and which of its names are Node's version folders (HEY-320).
 * @module
 */
import { lstatSync, type Stats } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { COMPILE_CACHE_DIR_NAME, COMPILE_CACHE_ENV, RUN_TMP_PREFIX } from "../test-host/session-temporary.ts";
import type { CacheFolder } from "./cache-root.types.ts";

/** A folder whose removal has begun is renamed to this prefix and its own name, so the next run finds it by name and finishes it. */
export const DOOMED_PREFIX = ".prune-doomed-";

/** `v<version>-<arch>-<tag>-<uid>`, as Node names the folder of one version's cache. */
const VERSION_FOLDER = /^v(\d+\.\d+\.\d+)-[A-Za-z0-9_]+-[0-9a-f]{8}-(\d+)$/;

/** What `name` is, when it is a version folder of the user `uid`, doomed or not; null for every other name, which is left alone. PURE. */
export function cacheFolderOf(name: string, uid: number): CacheFolder | null {
  const isDoomed = name.startsWith(DOOMED_PREFIX);
  const found = VERSION_FOLDER.exec(isDoomed ? name.slice(DOOMED_PREFIX.length) : name);
  return found === null || Number(found[2]) !== uid ? null : { name, version: found[1]!, doomed: isDoomed };
}

/**
 * The absolute path `NODE_COMPILE_CACHE` names in `env`, else `.cache/node-compile-cache` under `home`. A session the board started names its own private cache, inside its `TMPDIR`, which goes with
 * the session: that one is never the cache to limit, so the command run from a session reads the shared one. PURE.
 * @param environment the environment the cache root is read from
 * @param home the home directory
 */
export function cacheRootOf(environment: Readonly<Record<string, string | undefined>>, home: string): string {
  const named = environment[COMPILE_CACHE_ENV];
  const shared = named !== undefined && isAbsolute(named) && !basename(dirname(named)).startsWith(RUN_TMP_PREFIX);
  return shared ? resolve(named) : join(home, ".cache", COMPILE_CACHE_DIR_NAME);
}

/** Why nothing may be read or removed under `root`, or null when it may. A `root` that is not there is no reason: it holds nothing. */
export function rootRefusal(root: string): string | null {
  if (basename(root) !== COMPILE_CACHE_DIR_NAME) return `${root} is not named ${COMPILE_CACHE_DIR_NAME}`;
  const info = statOrNull(root);
  if (info?.isSymbolicLink()) return `${root} is a symbolic link`;
  return info === null || info.isDirectory() ? null : `${root} is not a directory`;
}

/** `lstat` of `path`, or null when nothing is there. Any other failure is thrown. */
export function statOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
