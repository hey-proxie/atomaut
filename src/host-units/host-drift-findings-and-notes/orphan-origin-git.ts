/**
 * The git reads that say where an installed unit file came from: the commit that deleted it, and the commit that added it on any ref, with the default `git` runner.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { REPO_ROOT, SHIPPED_DIR } from "../shipped-unit-texts-and-declarations.ts";
import type { OrphanOrigin } from "./index.types.ts";
import type { GitRunner, OrphanGitOptions } from "./orphan-origin-git.types.ts";

/**
 * WHERE DID THIS ORPHAN COME FROM? FOUR ANSWERS, AND THE THIRD IS WHY #2013 WAS FILED.
 *
 * `retiredHere` answers one question exactly -- did a commit in THIS history delete the unit file -- and
 * `orphanFinding` used to render its single `false` as *"NO COMMIT HERE EVER SHIPPED IT"*: a claim about
 * ADDITION read off a query about DELETION. `false` is true of three different worlds, and only two of
 * them had a case. The missing one is a unit shipped on a ref this checkout has not merged -- the state
 * every host-unit row passes through between installing a unit and merging the PR that ships it, #1858's
 * and #1993's included. Measured 2026-09-22 from the primary checkout: `host:check` called
 * `a11ign-worktree-prune.service` a hand-installed mystery while `git log --all` in the same tree, seconds
 * later, named the commit shipping it.
 *
 * THE ORDER IS LOAD-BEARING, NOT INCIDENTAL. Every RETIRED unit was also ADDED by some commit, and that
 * commit is still reachable from `--all` after the deletion -- so asking the addition question first would
 * relabel every retirement as pending. Verified against this repository's own history:
 * `a11ign-fleet-gated-nightly.timer` answers BOTH (added by 8dacbc254, deleted by b65b874a8). Deletion is
 * the later fact about a file that was added, so deletion decides.
 *
 * `null` FROM `retiredHere` STILL SHORT-CIRCUITS. A history that cannot say "never" cannot say "not
 * anywhere either", and asking `--all` on it would turn an honest UNKNOWN into a confident NEVER.
 * @param unit the string
 * @param [options]
 * @param options.shippedDir the string
 * @param options.git the function
 * @returns
 */
export function orphanOrigin(unit: string, { shippedDir: shippedDirectory = SHIPPED_DIR, git = defaultGit }: OrphanGitOptions = {}): OrphanOrigin {
  const retired = retiredHere(unit, { shippedDir: shippedDirectory, git });
  if (retired === true) return { state: "retired" };
  if (retired === null) return { state: "unreadable" };
  const sha = addedOnSomeRef(unit, { shippedDir: shippedDirectory, git });
  if (sha === null) return { state: "unreadable" };
  return sha === "" ? { state: "never" } : { state: "unmerged", sha };
}

/**
 * DID ANY REF'S HISTORY ADD THIS UNIT FILE? The adding commit's sha, `""` for no ref, `null` unanswerable.
 *
 * `--all` AND NOT THE DEFAULT `HEAD`, which is the entire point: the unit is absent from the checked-out
 * tree by the time this is asked, so HEAD is the one history guaranteed not to hold the answer. `--all`
 * spans every ref this checkout has, remote-tracking branches included, so a pushed and unmerged branch
 * answers here.
 *
 * `""` IS BOUNDED BY WHAT THIS CHECKOUT FETCHED, exactly as `retiredHere`'s is (#1993). The shallow guard
 * catches the depth-bounded case; it cannot catch a clone that fetched `main` alone, where no ref carries
 * the branch and the honest answer is still only "not in what I can see". That is why the `never` finding
 * keeps telling the reader to go and read the unit rather than to delete it.
 *
 * `--diff-filter=A` AND NOT A BARE `log`, so a commit that merely TOUCHED the path cannot answer a
 * question about the file coming into existence -- the same substitution one level down that this whole
 * function exists to undo.
 * @param unit the string
 * @param [options]
 * @param options.shippedDir the string
 * @param options.git the function
 * @returns
 */
export function addedOnSomeRef(unit: string, { shippedDir: shippedDirectory = SHIPPED_DIR, git = defaultGit }: OrphanGitOptions = {}): string | null {
  try {
    return addingCommit(join(shippedDirectory, unit), git);
  } catch {
    return null;
  }
}

function addingCommit(path: string, git: GitRunner): string | null {
  const sha = git(["log", "--all", "--diff-filter=A", "--format=%H", "-1", "--", path]).trim();
  if (sha !== "") return sha;
  return git(["rev-parse", "--is-shallow-repository"]).trim() === "true" ? null : "";
}

/**
 * DID A COMMIT HERE EVER DELETE THIS UNIT FILE? `true` retired, `false` never ours, `null` unanswerable.
 *
 * THREE VALUES AND NOT TWO, because a `git` that cannot answer (no history, a stub path in a test, a
 * checkout without the pack) would otherwise fall into whichever of the two branches the `catch` picked
 * -- and if it picked `retired` the check would recommend deleting a live unit for a second reason.
 * A shallow checkout cannot say never: the depth was chosen by whoever cloned, so an empty log is only evidence when the history is whole.
 * @param unit the string
 * @param [options]
 * @param options.shippedDir the string
 * @param options.git THREE VALUES AND NOT TWO, because a `git` that cannot answer (no history, a stub path in a test, a checkout without the pack) would otherwise fall into whichever of the two branches the `catch` picked -- and if it picked `retired` the check would recommend deleting a live unit for a second reason.
 * @returns
 */
export function retiredHere(unit: string, { shippedDir: shippedDirectory = SHIPPED_DIR, git = defaultGit }: OrphanGitOptions = {}): boolean | null {
  try {
    if (git(["log", "--diff-filter=D", "--format=%H", "-1", "--", join(shippedDirectory, unit)]).trim() !== "") {
      return true;
    }
    return git(["rev-parse", "--is-shallow-repository"]).trim() === "true" ? null : false;
  } catch {
    return null;
  }
}

/**
 * `git`, ASKED ABOUT THIS REPOSITORY AND NOT THE CALLER'S. `sandboxGitEnvironment()` drops every inherited
 * `GIT_*`, because `git` exports `GIT_DIR` into every hook environment -- and `host:check` is exactly
 * the kind of command a hook or a merge worktree runs, where an inherited `GIT_DIR` would answer the
 * "was this unit ever shipped?" question about a different repository entirely.
 * @param arguments_ the arguments to `git`, as `git` takes them
 */
export const defaultGit: GitRunner = (arguments_) =>
  execFileSync("git", ["-C", REPO_ROOT, ...arguments_], { encoding: "utf8", env: sandboxGitEnvironment() });
