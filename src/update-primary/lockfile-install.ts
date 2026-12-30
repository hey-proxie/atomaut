/** The install the primary needs when a move changed its lockfile. */

import type { ChangedPaths, ToolRunner } from "../update-primary.types.ts";
import { exitOf } from "./tool-run.ts";

/**
 * The one lockfile of this workspace. Every package resolves through the root `node_modules` it describes.
 * `pnpm-lock.yaml` since #2301, which deleted `package-lock.json`: asking about the old name would have
 * answered "no" for every move from then on, and the install below would never have run again.
 */
export const LOCKFILE = "pnpm-lock.yaml";

/**
 * DID THE MOVE CHANGE THE LOCKFILE? Asked of the two commits the checkout actually moved between, never of
 * the working tree, because the primary's tree is clean by construction and a clean tree answers "no".
 *
 * A HEAD that did not move asks nothing: there is no range, and a `git diff` of a commit against itself
 * would be a question whose answer is empty by construction.
 *
 * ASKED THROUGH `packages/guards/src/changed-files.ts`, the one place this repository asks git which paths a range
 * touched (#939), so a lockfile moved away is listed under the path it left. `changed` is that helper,
 * injected so a test can answer for git.
 *
 * It reads the answer as a LIST OF PATHS and looks for the lockfile by name, rather than treating any
 * output as "changed", so that a `run` answering something unexpected cannot install by accident.
 *
 * @param changed lists the paths a range touched
 * @param before the commit the checkout moved from
 * @param after the commit the checkout moved to
 */
export function lockfileMoved(changed: ChangedPaths, before: string, after: string) {
  if (before === after) return false;
  return changed([before, after], [LOCKFILE]).includes(LOCKFILE);
}

/**
 * INSTALL WHEN THE LOCKFILE MOVED, BECAUSE EVERY WORKTREE RESOLVES THIS CHECKOUT'S `node_modules` -- #1384.
 *
 * Measured 2026-09-13: #1380 (`8fe2db08`) added `@rstest/core` as a root devDependency. This script moved
 * the primary to the new lockfile and rebuilt, and nothing installed, so from 18:46Z every push from every
 * worktree on the host failed its pre-push typecheck with TS2307 on a module the shared `node_modules`
 * did not have, until `ceo` noticed and installed by hand.
 *
 * `install`, NEVER a clean install (`ceo`'s ruling on the row). `npm ci` deletes `node_modules` before it
 * installs, which removes it from under every worktree that is running a test or a push at that moment.
 * `pnpm install --frozen-lockfile` (since #2301) is not that: it links what the lockfile names into the
 * existing tree and refuses, rather than rewrites, a lockfile that disagrees with a manifest.
 *
 * A FAILED INSTALL IS REPORTED, NEVER SWALLOWED, the same way a failed build is, and for the same reason:
 * the checkout has already moved and is correct. The message also says a re-run will not retry, because
 * the next run finds HEAD already at the target and so asks no lockfile question at all.
 *
 * @param root the primary checkout to install in
 * @param runAt runs `argv` in `root`; throws on a non-zero exit
 */
export function installAt(root: string, runAt: ToolRunner) {
  try {
    runAt(root, ["pnpm", "install", "--frozen-lockfile"]);
  } catch (error) {
    throw new Error(`the primary moved to a new ${LOCKFILE}, but \`pnpm install\` failed (exit `
      + `${exitOf(error)}). Every worktree resolves THIS checkout's node_modules, so they are now resolving `
      + "a stale node_modules against the new lockfile, and a push from any of them can fail its typecheck "
      + "on a missing module. The build did not run. Re-running primary:update will NOT retry the install "
      + "(HEAD is already at the target), so run `pnpm install --frozen-lockfile` here by hand -- never "
      + "`npm ci`, which deletes node_modules from under every running worktree.", { cause: error });
  }
}
