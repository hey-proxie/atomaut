import { readPull } from "./base-reads.ts";
import { firstLine } from "./first-line.ts";
import type { Log, MoveOff, MoveWords } from "./move-base.types.ts";
import type { Step } from "./steps.types.ts";

/** What a move's log line says became of the base, and what its note says of it. */
export const MERGED: MoveWords = { became: "merged", why: "whose pull request merged" };

export const GONE: MoveWords = { became: "is gone with nothing merged from it", why: "whose branch is gone" };

/**
 * Moves a pull request off a base it can no longer merge into, a merged one or a gone one, to the default branch. `off` names the pull request, its base, the default
 * branch and the words for what became of the base. A move that worked is a line written to `log` and no note.
 * @param off the pull request, its base, the default branch and the words for what became of the base
 * @param log writes the line that says whether the move worked
 * @returns the note a retarget that failed needs, tried again on the next sweep; undefined when it moved.
 */
export function* moveOff(off: MoveOff, log: Log): Step<string | undefined> {
  const { url, base, defaultBranch, became, why } = off;
  const failure = yield* retarget(url, defaultBranch);
  if (failure === undefined) {
    log(`${url}: its base ${base} ${became}, so it now targets ${defaultBranch}`);
    return undefined;
  }
  log(`${url}: could not be retargeted from ${base} to ${defaultBranch}: ${failure}`);
  return `Needs retarget: ${url} still targets ${base}, ${why}; retarget failed, and atomaut tries again: ${failure}`;
}

/**
 * Moves the base of the pull request at `url` to `branch`, and reads it back. @returns the reason it did not move, or undefined when it did.
 * @param url the pull request's address
 * @param branch the branch to move the base to
 */
function* retarget(url: string, branch: string): Step<string | undefined> {
  try {
    yield ["pr", "edit", url, "--base", branch];
    return yield* unmovedReason(url, branch);
  } catch (error) {
    return firstLine(error);
  }
}

/**
 * Reads the base of the pull request at `url` back: the reason it is not `branch`, or undefined when it is.
 * @param url the pull request's address
 * @param branch the branch the base should now be
 */
function* unmovedReason(url: string, branch: string): Step<string | undefined> {
  const after = (yield* readPull(url)).base;
  return after === branch ? undefined : `GitHub still says the base is ${after}`;
}
