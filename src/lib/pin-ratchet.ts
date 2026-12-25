// @ts-check
/**
 * (#3232) A PIN ON A POPULATION'S CONTENT OR SIZE, AS A RATCHET AGAINST THE BASE THE CHANGE MERGES INTO.
 *
 * An exact pin (`assert.deepEqual(found, RECORDED)`, or a count) is true of ONE tree, so two honest pull requests that each add an entry are each
 * green against their own base and red together in the merge queue: the second is tested on top of the first, and the shared total (or the list a
 * textual merge reassembled) says something neither author wrote. It also fails on a SHRINK, which is a fault nobody has.
 *
 * The ratchet asks the question that stays true when changes compose: **which entries did THIS change add, and does each carry a declaration?**
 * The declaration (`{ name, reason }`) lives on the added entry itself and never in a shared total, so two changes that each add one are judged
 * each against its own base. An entry that is neither in the base nor declared fails; a shrink passes.
 *
 * THE BASE is `HEAD^1` on `merge_group` (the queue's merge commit, whose first parent is the tip it merges into) and the merge-base with
 * `origin/main` otherwise. A tree whose base cannot be read (the gate lays the tool into a project's tree, which has no repository of its
 * own: `resolveBase` says so) is judged STRICTLY, with nothing grandfathered, so every entry must be declared. That is never a skip: the
 * stricter form runs, and the reason it is the one that ran is returned for the message.
 *
 * THE TOOL'S REPOSITORY (#3245): `ci.yml`'s `gate` lays the tool out WITHOUT its `.git`, so the directory a pin scans is not a repository.
 * `ATOMAUT_TOOL_REPO` names the checkout the tool was laid out FROM (`$GITHUB_WORKSPACE`); `judgePin` reads the base and the base's files
 * there, and nowhere else reads the variable. Unset, or naming something that is not a repository of its own, the strict form runs as before.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinGitCli, type PinGit } from "./pin-git.ts";

export type Declaration = { name: string; reason: string };
export type Base = { ref: string } | { unreadable: string };
export type Scan = (root: string, base: { changed: Set<string> | null }) => string[];

const MERGE_GROUP = "merge_group";
/** The checkout a laid-out copy of the tool came from, for the one reader that needs a repository (`judgePin`). */
export const TOOL_REPO_ENV = "ATOMAUT_TOOL_REPO";

/**
 * The whole ratchet for one pinned population.
 * @param pin
 *   `scan(root, { changed })` lists the population under a tree laid out as `repo` is (`root/<path>`); `changed` is `changedSince` the base (`null`:
 *   scan everything), which a scan may ignore; `current` is what the live tree holds. `repo` is
 *   the tool's directory; `env[TOOL_REPO_ENV]`, where set, replaces it as the repository the base is read from.
 * @param pin.repo `scan(root, { changed })` lists the population under a tree laid out as `repo` is (`root/<path>`)
 * @param pin.paths the list of string
 * @param pin.scan the Scan
 * @param pin.current `current` is what the live tree holds.
 * @param pin.declared the list of Declaration
 * @param pin.env the env
 * @param pin.git answers what is asked of the repository; real git unless a test gives another
 * @returns `judged` says WHICH form ran, for the assertion message
 */
export function judgePin({ repo, paths, scan, current, declared, env = process.env, git = pinGitCli }: { repo: string; paths: string[]; scan: Scan; current: string[]; declared: Declaration[]; env?: NodeJS.ProcessEnv; git?: PinGit; }): { undeclared: string[]; judged: string; } {
  const repository = env[TOOL_REPO_ENV] || repo;
  const base = resolveBase(repository, env, git);
  if ("unreadable" in base) return { undeclared: undeclaredGrowth({ current, base: null, declared }), judged: `strictly, with nothing grandfathered (${base.unreadable})` };
  const atBase = scanAtBase({ repo: repository, ref: base.ref, paths, scan, changed: changedSince(repository, base.ref, git), git });
  return { undeclared: undeclaredGrowth({ current, base: atBase, declared }), judged: `as a ratchet against ${base.ref.slice(0, 9)}` };
}

/**
 * The entries of `current` that the base did not hold and that no declaration WITH A REASON covers. `base: null` grandfathers nothing.
 * @param given the entries to judge and the base they are judged against
 * @param given.current the entries the live tree holds
 * @param given.base the entries the base held, or null when none can be read
 * @param given.declared the entries declared with a reason
 */
export function undeclaredGrowth({ current, base, declared }: { current: string[]; base: string[] | null; declared: Declaration[]; }): string[] {
  const held = new Set(base);
  const reasoned = new Set(declared.filter((entry) => entry.reason.trim() !== "").map((entry) => entry.name));
  return current.filter((name) => !held.has(name) && !reasoned.has(name)).sort();
}

/**
 * `scan` run over `paths` as they were at `ref`, extracted into a throwaway directory (so the SAME scan that reads the live tree reads the base).
 * `changed` is handed to `scan` untouched, for a scan that can reuse what it already answered about the live tree (`changedSince`).
 * @param given the repository, commit and paths to scan, and the scan to run
 * @param given.repo the repository the base is read from
 * @param given.ref the commit whose files are extracted
 * @param given.paths the repository-relative paths to extract
 * @param given.scan the scan that lists the population
 * @param given.changed the paths the change touches, or null to scan everything
 * @param given.git answers what is asked of the repository
 */
export function scanAtBase({ repo, ref, paths, scan, changed = null, git = pinGitCli }: { repo: string; ref: string; paths: string[]; scan: Scan; changed?: Set<string> | null; git?: PinGit; }): string[] {
  const root = mkdtempSync(join(tmpdir(), "pin-ratchet-"));
  try {
    git.extract(root, { repo, ref, paths });
    return scan(root, { changed });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * (#3549) THE PATHS THIS CHANGE TOUCHES, so a scan of the base can re-read only those. Repository-relative; the live tree against `ref` (committed and
 * uncommitted tracked edits) plus every untracked file. `null` when the answer is not a plain set of edits and additions: a DELETION or a rename
 * removes a file the base held and the live tree no longer shows, so "no visited file was touched" no longer proves a base entry unchanged, and the
 * caller must scan the whole base. Never a guess: when git cannot say, it is `null` too.
 * @param repo the repository asked
 * @param ref the commit the live tree is compared with
 * @param git answers what is asked of the repository
 * @returns
 */
export function changedSince(repo: string, ref: string, git: PinGit = pinGitCli): Set<string> | null {
  try {
    const rows = git.changedPaths(repo, ref);
    return rows.some((row) => row.status.startsWith("D")) ? null : new Set([...rows.map((row) => row.path), ...git.untracked(repo)]);
  } catch {
    return null;
  }
}

/**
 * The commit this change merges into, or why it cannot be read. `repo` must BE a repository (its own top level), not a directory inside another:
 * the tool laid out under a project's `packages/agent-org` sits inside the PROJECT's repository, whose first parent is not the tool's base.
 * @param repo the directory the base is read from, which must be a repository of its own
 * @param env the environment, whose `GITHUB_EVENT_NAME` picks the base
 * @param git answers what is asked of the repository
 */
export function resolveBase(repo: string, env: NodeJS.ProcessEnv = process.env, git: PinGit = pinGitCli): Base {
  try {
    const top = realpathSync(git.topLevelOf(repo));
    return top === realpathSync(repo) ? { ref: baseCommit(repo, env, git) } : { unreadable: `\`${repo}\` is inside the repository at \`${top}\`, not a repository of its own` };
  } catch (error) {
    return { unreadable: `git could not name the base in \`${repo}\`: ${String(Error.isError(error) ? error.message : error).split("\n", 1)[0]}` };
  }
}

function baseCommit(repository: string, environment: NodeJS.ProcessEnv, git: PinGit): string {
  const ref = environment.GITHUB_EVENT_NAME === MERGE_GROUP ? "HEAD^1" : git.mergeBaseWithOriginMain(repository);
  return git.commitOf(repository, ref);
}
