/**
 * Paths a person reads under their home folder: written with `~` when they are inside it, and read back with the `~` expanded.
 */
import { join } from "node:path";

/**
 * The path with a leading `~` replaced by the home folder.
 * @param path the path as it was typed or read
 * @param home the person's home folder
 */
export const expandHome = (path: string, home: string) => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path);

/**
 * `path` as `~/…` when it is under the home folder, so a profile copied to another machine finds it there, and a line a person reads is short.
 * @param path the path to shorten
 * @param home the person's home folder
 */
export const inHome = (path: string, home: string): string => (path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);
