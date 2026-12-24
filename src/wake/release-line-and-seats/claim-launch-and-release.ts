/**
 * The linked worktree a claim is launched from, the directory layout under a root, the release of a claim this call could not use, and the reading of the install a claim reported.
 */
import { basename, join } from "node:path";
import { REFUSAL_EXCERPT } from "../../agents/herdr-agents.ts";
import { PRIMARY_CHECKOUT } from "../fyi-queue.ts";
import type { Exec } from "./claim-spawner.ts";
/**
 * The host's directory layout under one root: the linked worktrees AND the primary checkout beside them
 * (`PRIMARY_CHECKOUT` is `HOME_CHECKOUT`). `--worktrees-dir` moves the whole of it, because the claim's
 * `git fetch` runs IN the primary, which a CI runner does not have at the host's path (`spawnSync git ENOENT`).
 *
 * @param root the directory the layout lies under
 */
export function layoutUnder(root: string) {
  return { worktreesDir: root, primary: join(root, basename(PRIMARY_CHECKOUT)) };
}

/**
 * The linked worktree the claim is LAUNCHED from, created for the address if it has none.
 *
 * THE CLAIM NEEDS A LINKED-WORKTREE LAUNCH (`launchGate`), and the tick runs from the primary checkout -- so the spawner
 * needs a directory that is not the primary and is not somebody else's. `role-<name>` is the address's own: a spawn is
 * only made for a role no process holds, so nobody is working in it, which is exactly what the "any other linked
 * worktree" the order used to offer could not promise. It is created DETACHED at `origin/main` (no branch to collide
 * with), and an existing one is brought to `origin/main` only when that cannot lose anything: detached and clean. The
 * claim's own stale-rule guard is the backstop for one left behind, and it says so in the refusal. Moving an existing tree is best effort, and its failure is not a refusal: a tree that cannot be moved is still a launch directory.
 *
 * @param role the role the tree is launched for
 * @param options the seams and the layout the launch goes through
 * @param options.exec the runner of git's commands
 * @param options.exists whether a path exists, following links
 * @param options.worktreesDir the directory the linked worktrees are made in
 * @param options.primary the primary checkout the fetch runs in
 */
export function launchWorktree(role: string, { exec, exists, worktreesDir, primary }: { exec: Exec; exists: (path: string) => boolean; worktreesDir: string; primary: string; }): { dir: string; } | { refusal: string; } {
  const dir = join(worktreesDir, `role-${role}`);
  const git = (args: string[], cwd: string) => exec("git", args, { cwd, env: {} });
  const fetched = git(["fetch", "--quiet", "origin"], primary);
  if (fetched.status !== 0) return { refusal: `git fetch origin failed (${verdictLine(fetched.output)})` };
  if (!exists(dir)) return createTree({ git, dir, primary });
  refreshDetached({ git, dir });
  return { dir };
}

function createTree({ git, dir, primary }: { git: (args: string[], cwd: string) => ReturnType<Exec>; dir: string; primary: string; }): { dir: string; } | { refusal: string; } {
  const made = git(["worktree", "add", "--detach", dir, "origin/main"], primary);
  return made.status === 0 ? { dir } : { refusal: `could not create ${dir} (${verdictLine(made.output)})` };
}

function refreshDetached({ git, dir }: { git: (args: string[], cwd: string) => ReturnType<Exec>; dir: string; }): void {
  const onBranch = git(["symbolic-ref", "-q", "HEAD"], dir).status === 0;
  const dirty = git(["status", "--porcelain", "--untracked-files=no"], dir).output.trim() !== "";
  if (!onBranch && !dirty) git(["checkout", "--quiet", "--detach", "origin/main"], dir);
}

/**
 * The line of a command's output that says what happened: `row-claim` prints a board-snapshot notice before its
 * verdict, so the FIRST line names the snapshot and not the refusal.
 *
 * @param output what the command printed
 */
export function verdictLine(output: string) {
  const lines = output.split("\n").map((line) => line.trim()).filter(Boolean);
  const found = lines.find((line) => /NOT CLAIMED|REFUSED|COULD NOT|PARTIALLY WRITTEN|fatal:|error:/i.test(line));
  return (found ?? lines[lines.length - 1] ?? "no output").slice(0, REFUSAL_EXCERPT * 2);
}

/**
 * The install outcome the claim reported for its tree (agent-org#1265): the last segment of its STARTED line, which `claimLineFor` writes only when the claim ran
 * an install -- `installed`, `install failed: <first error line>` or `not ready: <what>`. `undefined` when the line names none: an adopted tree, or a tree with no
 * lockfile or with its modules already there. The claim's stdout is the one channel this spawn has to it, because the claim runs as its own process (`ROW_CLAIM`).
 *
 * @param output what the claim command printed
 */
export function installOfClaimLine(output: string): string | undefined {
  const started = output.split("\n").find((line) => line.startsWith("STARTED")) ?? "";
  return / \/ (installed|install failed: .+|not ready: .+)$/.exec(started)?.[1];
}
