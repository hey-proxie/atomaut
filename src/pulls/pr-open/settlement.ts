/** Whether the pull request an `edit` names is merged or closed, read once. */
import { EXIT_NOTHING_SENT } from "../../pr-open/exit-codes.ts";
import { defaultGit, diffBaseOf } from "../../pr-open/git-and-row-reads.ts";
import { flagAfter, messageOf } from "../../pr-open/invocation-arguments.ts";
import { REPO } from "../../project/project-identity.ts";
import type { Invocation, PullStateReader, Seams, Settlement } from "../pr-open.types.ts";
import { isSettledPull } from "../pr-state/settled-pull.ts";

/**
 * Whether the pull request an `edit` names is merged or closed, read once (HEY-543). After its tree check, so the selector is its number. A `create` has no pull request yet, and with no `pullState` it is taken for open.
 * @param invocation the mode and args `main` was given
 * @param invocation.mode the operation, `create` or `edit`
 * @param invocation.rest the args handed to `gh pr <mode>`
 * @param seams the seams `main` runs with
 * @returns the settlement, or the exit code of the refusal printed
 */
export function settlementOf({ mode, rest }: Invocation, seams: Seams): Settlement | number {
  if (mode !== "edit" || seams.pullState === undefined) return { isSettled: false };
  return readSettlement(rest, seams.pullState, seams);
}

/**
 * The settlement of the pull request `rest` names, said when it is settled. A state that cannot be read refuses the edit.
 * @param rest the args handed to `gh pr edit`
 * @param pullState reads a pull request's state
 * @param seams the seams `main` runs with
 */
function readSettlement(rest: string[], pullState: PullStateReader, seams: Seams): Settlement | number {
  const repository = flagAfter(rest, "--repo") ?? REPO;
  try {
    return saidSettlement(rest, namedState(pullState(repository, rest[0])), seams);
  } catch (error) {
    return unreadStateRefusal(`PR #${rest[0]} could not be read from ${repository} (${messageOf(error).split("\n", 1)[0]})`, seams);
  }
}

/**
 * The state read, which an answer that names none is not.
 * @param state what the read answered
 */
function namedState(state: string | null): string {
  if (state === null) throw new Error("the answer names no state");
  return state;
}

/**
 * The settlement `state` makes, with the line that says what a settled pull request is spared.
 * @param rest the args handed to `gh pr edit`
 * @param state the pull request's state
 * @param seams the seams `main` runs with
 * @param seams.git runs one git command
 * @param seams.out prints a note
 */
function saidSettlement(rest: string[], state: string, { git, out }: Seams): Settlement {
  const isSettled = isSettledPull(state);
  if (isSettled) out(`pr-open: #${rest[0]} is ${state.toLowerCase()}, so its files are not compared with ${diffBaseOf(rest, git ?? defaultGit)} and its acceptance is not run.\n`);
  return { isSettled };
}

/**
 * Refuses an edit whose pull request's state is unknown, and names no paperwork as missing.
 * @param what which state could not be read, from where, and why
 * @param seams the seams `main` runs with
 * @param seams.err prints a refusal
 */
function unreadStateRefusal(what: string, { err }: Seams): number {
  err(`pr-open: REFUSED -- the state of ${what}, so it cannot be said whether its files are still to be checked. Nothing was sent to GitHub (HEY-543).\n`);
  return EXIT_NOTHING_SENT;
}
