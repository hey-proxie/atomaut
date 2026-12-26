import type { MemoryPrimaries, MemoryPrimary, PrimaryCommand } from "./update-primary-git-memory.test.support.types.ts";

/**
 * Test support: the git calls `primary:update` makes to name a primary and move it, answered from one origin and its primary clones held as plain data. `update-primary-git-memory.e2e.test.ts` runs
 * one list of cases against this and git. It starts no program. A call it does not know is refused by name.
 */

/** The commit the origin was at when a primary was cloned, and the one it is at since. */
export const STALE = "1".repeat(40);
export const NEWEST = "2".repeat(40);
/** The origin's history, oldest first: a commit comes from every one before it. */
const HISTORY = [STALE, NEWEST];

export const primaryAtStale = (): MemoryPrimary => ({ head: STALE, main: STALE, tracked: STALE });

/** git's refusal, with its exit `status` and what it wrote on `stderr`. */
const failure = (status: number, stderr: string): Error => Object.assign(new Error(stderr), { status, stderr });

const unknown = (arguments_: readonly string[]): Error => new Error(`the stand-in git does not answer \`git ${arguments_.join(" ")}\``);

/** The `git` `primaryToUpdate` asks which repository a directory is in, over the `primaries` and their `worktrees`. */
export const commonDirectoryGit = ({ primaries, worktrees }: MemoryPrimaries) => (arguments_: string[], cwd: string): string => {
  if (arguments_.join(" ") !== "rev-parse --path-format=absolute --git-common-dir") throw unknown(arguments_);
  const root = worktrees.get(cwd) ?? (primaries.has(cwd) ? cwd : undefined);
  if (root === undefined) throw failure(128, "fatal: not a git repository (or any of the parent directories): .git");
  return `${root}/.git\n`;
};

/** Each call's answer by its whole argument list. */
const COMMANDS: Record<string, PrimaryCommand> = {
  "fetch origin": (primary) => (Object.assign(primary, { tracked: NEWEST }), ""),
  "rev-parse HEAD": (primary) => `${primary.head}\n`,
  "rev-parse refs/heads/main": (primary) => `${primary.main}\n`,
  "rev-parse refs/remotes/origin/main": (primary) => `${primary.tracked}\n`,
  "checkout --detach origin/main --quiet": (primary) => (Object.assign(primary, { head: primary.tracked }), ""),
};

/** The `git` `updatePrimary` runs in the one `primary`. */
export const primaryGit = (primary: MemoryPrimary) => (arguments_: string[]): string => {
  const command = COMMANDS[arguments_.join(" ")];
  if (command !== undefined) return command(primary);
  if (arguments_[0] === "merge-base") return ancestorCheck(primary, arguments_);
  if (arguments_[0] === "update-ref") return moveMain(primary, arguments_);
  throw unknown(arguments_);
};

/** `merge-base --is-ancestor refs/heads/main <sha>`, given as `arguments_`: exit 1 when the `primary`'s `main` is not one of the commits `<sha>` comes from. */
function ancestorCheck(primary: MemoryPrimary, arguments_: readonly string[]): string {
  const [, flag, ref, sha] = arguments_;
  if (flag !== "--is-ancestor" || ref !== "refs/heads/main") throw unknown(arguments_);
  const at = HISTORY.indexOf(primary.main);
  if (at === -1 || at > HISTORY.indexOf(sha!)) throw failure(1, "");
  return "";
}

/** `update-ref refs/heads/main <new> <old>`, given as `arguments_`: refused when the `primary`'s `main` is not at `<old>`. */
function moveMain(primary: MemoryPrimary, arguments_: readonly string[]): string {
  const [, ref, sha, old] = arguments_;
  if (ref !== "refs/heads/main" || sha === undefined) throw unknown(arguments_);
  if (primary.main !== old) throw failure(128, `fatal: cannot lock ref '${ref}'`);
  Object.assign(primary, { main: sha });
  return "";
}
