// @ts-check
/**
 * `isPrimaryWorktree` is the same `.git`-is-a-directory check that `pre-commit` and `post-checkout` use, imported rather than restated, so the three cannot disagree.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { hostPrimaryCheckout, primaryToUpdate } from "./checkout/primary-to-update.ts";
import { changedFiles } from "./lib/changed-files.ts";
import { isPrimaryWorktree } from "./lib/git/primary-worktree.ts";
import { sandboxGitEnvironment } from "./lib/git-environment.ts";
import { projectRootOrRefuse } from "./lib/state-files/settings-root.ts";
import type { GitRunner, MovedCommits, MoveSeams, UpdatePrimaryOptions } from "./update-primary.types.ts";
import { buildUnlessCurrent } from "./update-primary/build.ts";
import { moveLocalMain } from "./update-primary/local-main.ts";
import { installAt, lockfileMoved } from "./update-primary/lockfile-install.ts";
import { readPrimaryDrift } from "./update-primary/primary-drift.ts";
import { runTool } from "./update-primary/tool-run.ts";

export { primaryToUpdate } from "./checkout/primary-to-update.ts";

/** `--drift`: print where the host's primary stands against `origin/main`, and exit. */
export async function printDrift(): Promise<never> {
  const drift = readPrimaryDrift(await hostPrimaryCheckout());
  process.stdout.write(`${JSON.stringify({ asked: drift !== null, drift })}\n`);
  return process.exit(0);
}

/**
 * Move the primary `primaryToUpdate` names, saying which one it was. The command hands it this process's own seams; `moves` is what a test moves it with.
 *
 * @param seams what names the primary and moves it
 * @param seams.argv the command's arguments
 * @param seams.env the environment the host file is named in
 * @param seams.cwd the directory the command is run in
 * @param seams.git asks which repository `cwd` is in
 * @param seams.moves `updatePrimary`'s options for the root named; its own when not given
 */
export async function moveRequestedPrimary({ moves = () => ({}), ...seams }: MoveSeams = processSeams()) {
  const root = await primaryToUpdate({ ...seams, readHost: readHostFile });
  console.log(`primary:update: ${root}`);
  console.log(`primary checkout detached at origin/main (${updatePrimary(root, moves(root))})`);
}

/** This process's arguments, environment and directory, and the real git. */
function processSeams(): MoveSeams {
  return {
    argv: process.argv.slice(2), env: process.env, cwd: process.cwd(),
    git: (commandArguments, cwd) => execFileSync("git", commandArguments, { cwd, env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
  };
}

/** The parsed JSON of the host file at `path`, or `null` when it is missing or does not parse. */
function readHostFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/**
 * This fetches, then detaches at `origin/main`, and nothing else: the primary is read-only except fast-forward, and the `post-checkout` hook would undo any other move.
 * It refuses a linked worktree, since detaching it would drop the branch it holds.
 * `before` is read before the checkout, since afterwards HEAD is the new commit and the old one is the only way to ask what the move changed.
 * The install runs before the build, because the build compiles against `node_modules`.
 * @param root the primary checkout to move
 * @param options the git runner, the tool runner and the reader of the paths a range touched, each defaulted
 * @param options.run runs a git command in `root` and returns its output
 * @param options.runAt runs `argv` (its first element names the tool, always `pnpm`) in `root`; throws on a non-zero exit
 * @param options.changed the paths a range touched
 */
export function updatePrimary(root: string, options: UpdatePrimaryOptions = {}) {
  const { run = (commandArguments: string[]) => execFileSync("git", commandArguments, { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8" }), runAt = runTool, changed = (range: string[], pathspec: string[]) => changedFiles(range, { repoRoot: root, pathspec }) } = options;
  projectRootOrRefuse(root, "`primary:update` (the primary checkout)");
  refuseWhenNotPrimary(root);
  const { before, sha } = detachAtOriginMain(run);
  moveLocalMain(run, sha);
  if (lockfileMoved(changed, before, sha)) installAt(root, runAt);
  buildUnlessCurrent(root, runAt, { before, sha });
  return sha;
}

function refuseWhenNotPrimary(root: string) {
  if (!isPrimaryWorktree(root)) {
    throw new Error(`${root} is not the primary checkout (its .git is a linked worktree's, not a real `
      + "directory) — this script only ever updates the primary. Use plain `git pull`/`git fetch` here.");
  }
}

function detachAtOriginMain(run: GitRunner): MovedCommits {
  run(["fetch", "origin"]);
  const before = run(["rev-parse", "HEAD"]).trim();
  run(["checkout", "--detach", "origin/main", "--quiet"]);
  const sha = run(["rev-parse", "HEAD"]).trim();
  return { before, sha };
}
