// @ts-check
/**
 * THE STATE-DIRECTORY MOVE: the state directories a host that declares no `stateDir` reads took the tool's name, so the cache default moved
 * from `~/.cache/a11ign` to `~/.cache/atomaut` and the ticket-mode default from `~/.local/state/agent-org` to `~/.local/state/atomaut`.
 * This moves the old directories into the new ones, so that host keeps the state it had.
 *
 * IT IS GATED ON THE HOST FILE. A host that DECLARES a `stateDir` reads that directory and not the defaults, so there is no state here to
 * move, and moving the old directories could strand a host that declares an old default by name. Such a host is skipped and nothing is
 * moved; a host file that is absent or cannot be read declares none, and its state moves.
 *
 * THE MOVE ITSELF IS `folder-move.ts`'s, judged by the directories and not by what is loaded: each old path keeps a link to the new directory,
 * so a live run, a git worktree or a queue entry that names it still reaches its files (HEY-280). When both directories of a pair stand, that
 * pair is untouched and `warn` says so, because merging two state trees is not this migration's to guess at; one pair moving never holds the
 * other back.
 *
 * WHAT A LIVE RUN RECREATED IS NOT A SECOND STATE TREE EITHER. A move of before HEY-280 left no link, so live runs recreated files under the old
 * ticket directory's `tickets/worktrees`. An old one that holds nothing else, and no git worktree, is set aside in the new one.
 *
 * ONE LEFTOVER IS NOT A SECOND STATE TREE. Older versions of the lab's `run-job.yml` spelled `~/.cache/a11ign/lab-jobs` themselves and so
 * recreated the old cache directory after the move. Nothing deletes the records they left there, so an old directory that holds nothing but
 * those, or nothing at all, is left alone without a word (HEY-254). Any other entry still warns.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { moveFolder, type MovableFolder, type Warn } from "./folder-move.ts";
import { standingFacts, standingFactsPath } from "./standing-facts.ts";

/** The entries older versions of the lab's playbook have left under the old cache directory after the move. */
const WRITTEN_BY_THE_PLAYBOOK: readonly string[] = ["lab-jobs"];

/**
 * Move the old default state directories into the new ones, for a host that declares no `stateDir`.
 * @param seams the home to move under, the host file to gate on and where warnings go
 * @param seams.home the machine's home the state directories sit under
 * @param seams.hostPath the host file whose `stateDir` the gate reads
 * @param seams.warn where warnings go
 * @returns one line per directory that moved or was set aside; none otherwise
 */
export function migrateStateDirs({ home, hostPath, warn }: { home: string, hostPath: string, warn: Warn }): string[] {
  const standing = standingFacts(standingFactsPath(home));
  return stateFolders({ home, hostPath }).flatMap((folder) => moveFolder(folder, warn, standing));
}

/**
 * The state directories the rename moves on this host: the defaults a host that declares no `stateDir` reads; none for one that does.
 * @param seams the home and the host file
 * @param seams.home the machine's home the state directories sit under
 * @param seams.hostPath the host file whose `stateDir` the gate reads
 */
export function stateFolders({ home, hostPath }: { home: string, hostPath: string }): MovableFolder[] {
  if (declaresStateDir(hostPath)) return [];
  const what = "state directory";
  return [
    { old: join(home, ".cache/a11ign"), next: join(home, ".cache/atomaut"), what, isLeftover: () => false, isWrittenOutside: (dir) => holdsOnly(dir, WRITTEN_BY_THE_PLAYBOOK) },
    { old: join(home, ".local/state/agent-org"), next: join(home, ".local/state/atomaut"), what, isLeftover: holdsOnlyRunLeftovers, isWrittenOutside: () => false },
  ];
}

/** Whether the old ticket directory `dir` holds nothing but files live runs recreated: `tickets/worktrees`, with no git worktree in it. */
const holdsOnlyRunLeftovers = (dir: string): boolean =>
  holdsOnly(dir, ["tickets"]) && (holdsOnly(dir, []) || holdsOnly(join(dir, "tickets"), ["worktrees"])) && !holdsGit(dir);

/** Whether a `.git` is anywhere under `dir`. A directory that cannot be listed may hold one. */
function holdsGit(dir: string): boolean {
  const listed = attempt(() => readdirSync(dir, { withFileTypes: true }));
  if (!listed.ok || listed.value.some(({ name }) => name === ".git")) return true;
  return listed.value.some((entry) => entry.isDirectory() && holdsGit(join(dir, entry.name)));
}

/**
 * Whether every entry of `dir` is one of `names`; an empty directory is. One that cannot be listed may hold anything, so it is not.
 * @param dir the directory to list
 * @param names the entries it may hold
 * @returns whether it holds nothing else
 */
function holdsOnly(dir: string, names: readonly string[]): boolean {
  try {
    return readdirSync(dir).every((entry) => names.includes(entry));
  } catch {
    return false;
  }
}

/**
 * Whether the host file at `hostPath` declares a `stateDir`. A file that is absent, is not an object, or cannot be read declares none.
 * @param hostPath the host file to read
 * @returns whether it declares a `stateDir`
 */
function declaresStateDir(hostPath: string): boolean {
  try {
    const parsed: unknown = JSON.parse(readFileSync(hostPath, "utf8"));
    return parsed !== null && typeof parsed === "object" && Object.hasOwn(parsed, "stateDir");
  } catch {
    return false;
  }
}
