// @ts-check
/**
 * A repository's `.atomaut/` read from a checkout's own files: what its owner is about to commit. Only `guidance check` reads it; a brief reads {@link ./git-source.ts}.
 */
import { access, lstat, readdir, readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { GUIDANCE_FOLDER, refuseUnread } from "./git-source.ts";
import type { GuidanceFile, GuidanceSource } from "./guidance.types.ts";

/**
 * The guidance in the files of the checkout at `root`, or null when it has no `.atomaut/` folder. A symbolic link is listed and not followed, as from git.
 * @param root the checkout's folder
 */
export async function folderSourceOf(root: string): Promise<GuidanceSource | null> {
  const folder = await attemptAsync(() => lstat(join(root, GUIDANCE_FOLDER)));
  if (!folder.ok || !folder.value.isDirectory()) return null;
  const files = await filesUnder(root, GUIDANCE_FOLDER);
  const read = async (path: string): Promise<string> => {
    refuseUnread(files.find((file) => file.path === path));
    return readFile(join(root, path), "utf8");
  };
  return { ref: "the checkout's files", files, read, exists: (path) => isInside(root, path) };
}

/** The files and links under `folder` of `root`, by their path from `root`. */
async function filesUnder(root: string, folder: string): Promise<GuidanceFile[]> {
  const entries = await readdir(join(root, folder), { withFileTypes: true });
  const found = await Promise.all(entries.map(async (entry) => {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return filesUnder(root, path);
    const { size } = await lstat(join(root, path));
    return [{ path, bytes: size, ...(entry.isSymbolicLink() && { isLink: true }) }];
  }));
  return found.flat().toSorted((first, second) => compareCodeUnits(first.path, second.path));
}

/** Whether `root` holds `path`; a path that leads out of it is not held. */
async function isInside(root: string, path: string): Promise<boolean> {
  const from = relative(root, resolve(root, path));
  if (from.startsWith("..") || isAbsolute(from)) return false;
  const found = await attemptAsync(() => access(join(root, from)));
  return found.ok;
}
