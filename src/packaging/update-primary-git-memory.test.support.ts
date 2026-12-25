/**
 * Test support: the git calls `primary:update` makes to name a primary and move it, answered from one origin and its primary clones held as plain data. `update-primary-git-memory.e2e.test.ts` runs
 * one list of cases against this and git. It starts no program. A call it does not know is refused by name.
 */

/** The commit the origin was at when a primary was cloned, and the one it is at since. */
export const STALE = "1".repeat(40);
export const NEWEST = "2".repeat(40);
/** The origin's history, oldest first: a commit comes from every one before it. */
const HISTORY = [STALE, NEWEST];

/** One primary clone: its detached `HEAD`, its local `main` and its `origin/main`. */
export type MemoryPrimary = { head: string; main: string; tracked: string };

export const primaryAtStale = (): MemoryPrimary => ({ head: STALE, main: STALE, tracked: STALE });

/** The primaries by their folder, and each linked worktree's folder with the primary it is of. */
export type MemoryPrimaries = { primaries: Map<string, MemoryPrimary>; worktrees: Map<string, string> };

/** git's refusal, with its exit `status` and what it wrote on `stderr`. */
const failure = (status: number, stderr: string): Error => Object.assign(new Error(stderr), { status, stderr });

const unknown = (args: readonly string[]): Error => new Error(`the stand-in git does not answer \`git ${args.join(" ")}\``);

/** The `git` `primaryToUpdate` asks which repository a directory is in, over the `primaries` and their `worktrees`. */
export const commonDirectoryGit = ({ primaries, worktrees }: MemoryPrimaries) => (args: string[], cwd: string): string => {
  if (args.join(" ") !== "rev-parse --path-format=absolute --git-common-dir") throw unknown(args);
  const root = worktrees.get(cwd) ?? (primaries.has(cwd) ? cwd : undefined);
  if (root === undefined) throw failure(128, "fatal: not a git repository (or any of the parent directories): .git");
  return `${root}/.git\n`;
};

/** Each call's answer by its whole argument list. */
const COMMANDS: Record<string, (primary: MemoryPrimary) => string> = {
  "fetch origin": (primary) => (Object.assign(primary, { tracked: NEWEST }), ""),
  "rev-parse HEAD": (primary) => `${primary.head}\n`,
  "rev-parse refs/heads/main": (primary) => `${primary.main}\n`,
  "rev-parse refs/remotes/origin/main": (primary) => `${primary.tracked}\n`,
  "checkout --detach origin/main --quiet": (primary) => (Object.assign(primary, { head: primary.tracked }), ""),
};

/** The `git` `updatePrimary` runs in the one `primary`. */
export const primaryGit = (primary: MemoryPrimary) => (args: string[]): string => {
  const command = COMMANDS[args.join(" ")];
  if (command !== undefined) return command(primary);
  if (args[0] === "merge-base") return ancestorCheck(primary, args);
  if (args[0] === "update-ref") return moveMain(primary, args);
  throw unknown(args);
};

/** `merge-base --is-ancestor refs/heads/main <sha>`, given as `args`: exit 1 when the `primary`'s `main` is not one of the commits `<sha>` comes from. */
function ancestorCheck(primary: MemoryPrimary, args: readonly string[]): string {
  const [, flag, ref, sha] = args;
  if (flag !== "--is-ancestor" || ref !== "refs/heads/main") throw unknown(args);
  const at = HISTORY.indexOf(primary.main);
  if (at === -1 || at > HISTORY.indexOf(sha!)) throw failure(1, "");
  return "";
}

/** `update-ref refs/heads/main <new> <old>`, given as `args`: refused when the `primary`'s `main` is not at `<old>`. */
function moveMain(primary: MemoryPrimary, args: readonly string[]): string {
  const [, ref, sha, old] = args;
  if (ref !== "refs/heads/main" || sha === undefined) throw unknown(args);
  if (primary.main !== old) throw failure(128, `fatal: cannot lock ref '${ref}'`);
  Object.assign(primary, { main: sha });
  return "";
}
