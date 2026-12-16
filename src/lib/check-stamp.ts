/**
 * What `check:changed` last passed on, as a git tree, which the ticket-mode hook compares with what a worker pushes (HEY-137).
 *
 * A tree and not a commit: a worker runs the check, then commits what it checked. The tree of the checked working copy is the new commit's tree, so no run is repeated; a commit that holds anything the check
 * did not see has another tree. The stamp is under `node_modules/.cache`, which no commit carries, so a fresh checkout starts with none.
 *
 * @module
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { sandboxGitEnv } from "./git-env.ts";

export interface CheckStamp { tree: string; at: number }

/** The directory `check:changed` keeps what it remembers about the checkout at `root` in. */
export const checkCacheDirectory = (root: string): string => join(root, "node_modules", ".cache", "check-changed");

/** Where the stamp of the checkout at `root` is. */
export const stampPathOf = (root: string): string => join(checkCacheDirectory(root), "passed.json");

/**
 * The tree the working copy at `root` would be committed as: tracked and untracked files, `.gitignore` honoured. It is built in a temporary index, so the checkout's own is left as it is.
 */
export function treeOfWorkingCopy(root: string): string {
  const scratch = mkdtempSync(join(tmpdir(), "check-stamp-"));
  try {
    return treeThroughIndex(root, join(scratch, "index"));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The tree of everything in the working copy at `root`, staged into the index at `index`. */
function treeThroughIndex(root: string, index: string): string {
  copyRealIndex(root, index);
  const env = { GIT_INDEX_FILE: index };
  gitOutput(root, ["add", "-A"], env);
  return gitOutput(root, ["write-tree"], env);
}

/**
 * Start `index` as a copy of the index of the checkout at `root`, so a tracked file that `.gitignore` also matches stays in the tree. The copy keeps the original's time: git compares it with a file's to see a
 * change made in the same instant.
 */
function copyRealIndex(root: string, index: string): void {
  const real = resolve(root, gitOutput(root, ["rev-parse", "--git-path", "index"]));
  if (existsSync(real)) cpSync(real, index, { preserveTimestamps: true });
}

/** `git` in `root` with `args` and `extraEnv`, its trimmed output; a failure throws with what `git` said. */
export function gitOutput(root: string, args: readonly string[], extraEnv: Record<string, string> = {}): string {
  const result = spawnSync("git", args, { cwd: root, env: sandboxGitEnv(extraEnv), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(result.stderr ?? String(result.error)).trim()}`);
  return result.stdout.trim();
}

/** The tree a run checked, null when there is none to vouch for, and the `base` its caller named, if any. */
export type CheckedRun = Readonly<{ tree: string | null; base?: string }>;

/**
 * What a finished check leaves in the checkout at `root`, given the stages that `failed` and what was `run`. A failure, or a tree that could not be made, leaves no stamp. A pass stamps its tree, but not one
 * against a named base, which leaves what was there.
 */
export function settleStamp(root: string, failed: readonly string[], run: CheckedRun): void {
  if (failed.length > 0 || run.tree === null) rmSync(stampPathOf(root), { force: true });
  else if (run.base === undefined) writeStamp(root, run.tree);
}

/** Stamp `tree` as passed, `at` that time, in the checkout at `root`. */
export function writeStamp(root: string, tree: string, at = Date.now()): void {
  mkdirSync(dirname(stampPathOf(root)), { recursive: true });
  writeFileSync(stampPathOf(root), `${JSON.stringify({ tree, at } satisfies CheckStamp)}\n`);
}

/** The stamp of the checkout at `root`, or null when there is none or it cannot be read: either way the check has not been shown to have passed. */
export function readStamp(root: string): CheckStamp | null {
  try {
    const stamp = JSON.parse(readFileSync(stampPathOf(root), "utf8")) as Partial<CheckStamp> | null;
    return typeof stamp?.tree === "string" && typeof stamp.at === "number" ? { tree: stamp.tree, at: stamp.at } : null;
  } catch {
    return null;
  }
}

/** The refusal for a push of `headTree` when `stamp` is what the check last passed on, or null when they are the same tree. PURE. */
export function stampRefusal(stamp: CheckStamp | null, headTree: string): string | null {
  if (stamp === null) return checkRefusal("no stamp");
  return stamp.tree === headTree ? null : checkRefusal("it last passed on another tree");
}

/** What a push is refused with, saying `why` the check does not cover what it would send. PURE. */
export function checkRefusal(why: string): string {
  return `run \`pnpm run check:changed\` before you push: it has not passed on the commit you are pushing (${why}). Commit everything it checked, or run it again after your last change, then push. `
    + "Untracked files count. A branch cut before check:changed recorded its passes needs `origin/main` merged into it first.";
}
