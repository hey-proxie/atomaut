import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { OwnerReadDependencies } from "./worktree-owner-file.types.ts";

/** The stamp's filename, inside the worktree it names. */
export const OWNER_FILE = ".a11y-owner";

/**
 * The session that stamped `worktree`, or null when nobody did.
 *
 * NULL IS NOT "nobody is using it" -- it is "nobody said". Every tree made before this shipped answers
 * null, and a caller that reads that as "free" has made the same substitution this row is about.
 *
 * @param worktree the worktree whose stamp is read
 * @param seams the file system the stamp is read through
 * @param seams.exists says whether the stamp's file is there
 * @param seams.read answers the stamp's text
 * @returns the owner, or null
 */
export function worktreeOwner(worktree: string, { exists = existsSync, read = (p: string) => readFileSync(p, "utf8") }: OwnerReadDependencies = {}): string | null {
  const path = join(worktree, OWNER_FILE);
  if (!exists(path)) return null;
  const owner = String(read(path)).trim();
  return owner === "" ? null : owner;
}
