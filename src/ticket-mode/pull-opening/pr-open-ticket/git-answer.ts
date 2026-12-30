// @ts-check
/** A `git` answer that may not be readable. */

import type { GitSync } from "../index.types.ts";

/**
 * `git`'s answer, or null when git cannot give one: an unreadable answer is "cannot say", never a value.
 * @param git runs `git` with the given args and returns its output
 * @param commandArguments the arguments to `git`
 */
export const gitOrNull = (git: GitSync, commandArguments: string[]): string | null => {
  try {
    return git(commandArguments).trim() || null;
  } catch {
    return null;
  }
};
