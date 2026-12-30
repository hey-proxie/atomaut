/**
 * What git says of one ref or one tree's HEAD, keeping "no" apart from "could not ask".
 */

import type { defaultRun } from "../../claim-runners-and-vocabulary.ts";
import type { ExitStatusCarrier, RefExistsOptions } from "./git-refs.types.ts";

/**
 * `git` answering "no such ref" (`absentStatus`) is false, and a zero exit is true. Any other failure throws, because "could not ask" is not "absent", and creating a branch on a guess is how the incident started.
 * @param arguments_ the git arguments
 * @param asked how the answer is read
 * @param asked.absentStatus the exit status that means the ref is absent
 * @param asked.what what is being asked about, for the message
 * @param run the function that runs commands
 * @returns whether the ref exists
 */
export function doesGitRefExist(arguments_: string[], { absentStatus, what }: RefExistsOptions, run: typeof defaultRun): boolean {
  try {
    run("git", arguments_);
    return true;
  } catch (error) {
    if (exitStatusOf(error) === absentStatus) return false;
    throw new Error(`row-claim: could not ask git whether ${what} exists -- refusing to create it on a guess. `
      + `${(error as Error).message}`, { cause: error });
  }
}

/**
 * The exit status a failed command carries, or `null` when it carries none.
 * @param error the thrown error
 */
export function exitStatusOf(error: unknown): number | null {
  const status = (error as ExitStatusCarrier | null)?.status;
  return typeof status === "number" ? status : null;
}

/**
 * The branch checked out in a worktree, or `null` when it is detached or cannot be read.
 * @param worktree the directory to read
 * @param run the function that runs commands
 * @returns the branch checked out there, `null` when detached or unreadable
 */
export function headBranchOf(worktree: string, run: typeof defaultRun): string | null {
  try {
    return String(run("git", ["-C", worktree, "symbolic-ref", "--short", "HEAD"])).trim() || null;
  } catch {
    return null;
  }
}
