// @ts-check
/**
 * THE STATE-DIRECTORY MOVE: the state directories a host that declares no `stateDir` reads took the tool's name, so the cache default moved
 * from `~/.cache/a11ign` to `~/.cache/atomaut` and the ticket-mode default from `~/.local/state/agent-org` to `~/.local/state/atomaut`.
 * This moves the old directories into the new ones, so that host keeps the state it had.
 *
 * THERE IS NOW ONE DEFAULT, `~/.local/state/atomaut` (HEY-569, ADR 0044). After the two moves above, each entry of `~/.cache/atomaut` moves into it on
 * its own, because both folders stand on a ticket-mode host. `tmp` stays: it holds the temporary files of live runs, not state. So
 * `~/.cache/atomaut` stays a folder, with `tmp` and a link per moved entry. An entry at both paths keeps the new one and sets the old one aside.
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
import { mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

import { defaultStateDirectory } from "../../host/default-state-directory.ts";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { nameStamp } from "../write-atomic.ts";
import { finishMove, isLinkTo, isWaitingToMove, linkBackToOld, moveFolder } from "./folder-move.ts";
import type { MovableFolder, Warn } from "./index.types.ts";
import { standingFacts, standingFactsPath } from "./standing-facts.ts";
import type { StateFolderSeams, StateMigrationSeams } from "./state-directory-migration.types.ts";

/** The entries older versions of the lab's playbook have left under the old cache directory after the move. */
const WRITTEN_BY_THE_PLAYBOOK: readonly string[] = ["lab-jobs"];
/** The entry of `~/.cache/atomaut` that holds temporary files and not state, so it never moves. */
const TEMPORARY_FILES = "tmp";
/** What `folder-move.ts` adds to a path to prepare its link. */
const PREPARED_LINK_SUFFIX = /\.moved-link$/;

/**
 * Move the old default state directories into the new ones, and then the entries of `~/.cache/atomaut` into the one default, for a host that declares no `stateDir`.
 * The entries are listed only after the folders have moved: before that an older host shows none, and a target made for one would stand in the way of a folder's move.
 * @param seams the home to move under, the host file to gate on and where warnings go
 * @param seams.home the machine's home the state directories sit under
 * @param seams.hostPath the host file whose `stateDir` the gate reads
 * @param seams.warn where warnings go
 * @returns one line per directory or entry that moved or was set aside; none otherwise
 */
export function migrateStateDirectories({ home, hostPath, warn }: StateMigrationSeams): string[] {
  const standing = standingFacts(standingFactsPath(home));
  const move = (folder: MovableFolder) => moveFolder(folder, warn, standing);
  const folders = stateFolders({ home, hostPath }).flatMap(move);
  return [...folders, ...entriesToMove({ home, hostPath }, warn).flatMap(move)];
}

/**
 * Make each entry of `~/.cache/atomaut` that has not moved reachable in the default state directory, for an update that may move nothing.
 * @param seams the home, the host file to gate on and where warnings go
 * @param seams.home the machine's home the state directories sit under
 * @param seams.hostPath the host file whose `stateDir` the gate reads
 * @param seams.warn where warnings go
 */
export function linkStateEntries({ home, hostPath, warn }: StateMigrationSeams): void {
  const entries = entriesToMove({ home, hostPath }, warn);
  for (const entry of entries) {
    finishMove(entry, warn);
    linkBackToOld(entry);
  }
}

/** The {@link stateEntries} of the host `seams` names, any it cannot list said on `warn`, once the folder they go into is there for any that waits. */
function entriesToMove(seams: StateFolderSeams, warn: Warn): MovableFolder[] {
  const entries = stateEntries(seams, warn);
  makeTargetOf(entries, seams.home);
  return entries;
}

/**
 * The entries of `~/.cache/atomaut` that move into the default state directory, on a host that declares no `stateDir`; a moved one is among them, by its link.
 * @param seams the home and the host file
 * @param seams.home the machine's home the state directories sit under
 * @param seams.hostPath the host file whose `stateDir` the gate reads
 * @param warn where a folder that cannot be listed is said
 */
export function stateEntries({ home, hostPath }: StateFolderSeams, warn: Warn = () => {}): MovableFolder[] {
  if (hasStateDirectory(hostPath)) return [];
  const [from, to] = [join(home, ".cache/atomaut"), defaultStateDirectory(home)];
  return entryNames(from, warn).filter((name) => name !== TEMPORARY_FILES).map((name) => stateEntry(from, to, name)).filter((entry) => !isOneAtBothPaths(entry));
}

/** The entry `name` of `from`, which moves into `to`. When it stands at both, the one in `to` stays and the old one is set aside beside it. */
const stateEntry = (from: string, to: string, name: string): MovableFolder => ({
  old: join(from, name), next: join(to, name), what: "state entry", isLeftover: () => true, isWrittenOutside: () => false,
  asideIn: () => join(to, `left-in-old-${nameStamp()}-${name}`),
});

/** The names of the entries of `directory`; one that is there and cannot be listed is said on `warn`. A prepared link names its entry, so a move cut short after the rename is finished. */
export function entryNames(directory: string, warn: Warn): string[] {
  const listed = attempt(() => readdirSync(directory));
  if (!listed.ok) {
    sayUnlisted(directory, listed.error, warn);
    return [];
  }
  return [...new Set(listed.value.map((name) => name.replace(PREPARED_LINK_SUFFIX, "")))];
}

/** Say on `warn` why `directory` could not be listed, from the `error` of the listing; one that is not there, or is no folder, has no entry to move. */
function sayUnlisted(directory: string, error: unknown, warn: Warn): void {
  const { code } = error as NodeJS.ErrnoException;
  if (code !== "ENOENT" && code !== "ENOTDIR") warn(`atomaut update: the entries of ${directory} were not moved: ${messageOf(error)}`);
}

/**
 * Whether both paths of `entry`, its `old` and its `next`, already lead to one file, as when a person linked one folder to the other. Setting "the old one" aside would then move the only copy.
 * The link a held move leaves at the new path is not that: it is what the next move replaces.
 */
export function isOneAtBothPaths({ old, next }: MovableFolder): boolean {
  if (isOneFile(dirname(old), dirname(next))) return true;
  return !isLinkTo(next, old) && !isLinkTo(old, next) && isOneFile(old, next);
}

/** Whether `first` and `second` both lead somewhere, and to the same place. */
function isOneFile(first: string, second: string): boolean {
  const same = attempt(() => realpathSync(first) === realpathSync(second));
  return same.ok && same.value;
}

/** Make the default state directory under `home` when one of `entries` waits to go into it. One that cannot be made is said by the move that needs it. */
function makeTargetOf(entries: readonly MovableFolder[], home: string): void {
  if (entries.some(isWaitingToMove)) attempt(() => mkdirSync(defaultStateDirectory(home), { recursive: true }));
}

/**
 * The state directories the rename moves on this host: the defaults a host that declares no `stateDir` reads; none for one that does.
 * @param seams the home and the host file
 * @param seams.home the machine's home the state directories sit under
 * @param seams.hostPath the host file whose `stateDir` the gate reads
 */
export function stateFolders({ home, hostPath }: StateFolderSeams): MovableFolder[] {
  if (hasStateDirectory(hostPath)) return [];
  const what = "state directory";
  return [
    { old: join(home, ".cache/a11ign"), next: join(home, ".cache/atomaut"), what, isLeftover: () => false, isWrittenOutside: (directory) => hasOnly(directory, WRITTEN_BY_THE_PLAYBOOK) },
    { old: join(home, ".local/state/agent-org"), next: join(home, ".local/state/atomaut"), what, isLeftover: hasOnlyRunLeftovers, isWrittenOutside: () => false },
  ];
}

/**
 * Whether the old ticket directory holds nothing but files live runs recreated: `tickets/worktrees`, with no git worktree in it.
 * @param directory the old ticket directory to list
 */
const hasOnlyRunLeftovers = (directory: string): boolean =>
  hasOnly(directory, ["tickets"]) && (hasOnly(directory, []) || hasOnly(join(directory, "tickets"), ["worktrees"])) && !hasGit(directory);

/**
 * Whether a `.git` is anywhere under `directory`. A directory that cannot be listed may hold one.
 * @param directory the directory to search
 */
function hasGit(directory: string): boolean {
  const listed = attempt(() => readdirSync(directory, { withFileTypes: true }));
  if (!listed.ok || listed.value.some(({ name }) => name === ".git")) return true;
  return listed.value.some((entry) => entry.isDirectory() && hasGit(join(directory, entry.name)));
}

/**
 * Whether every entry of `directory` is one of `names`; an empty directory is. One that cannot be listed may hold anything, so it is not.
 * @param directory the directory to list
 * @param names the entries it may hold
 * @returns whether it holds nothing else
 */
function hasOnly(directory: string, names: readonly string[]): boolean {
  try {
    return readdirSync(directory).every((entry) => names.includes(entry));
  } catch {
    return false;
  }
}

/**
 * Whether the host file at `hostPath` declares a `stateDir`. A file that is absent, is not an object, or cannot be read declares none.
 * @param hostPath the host file to read
 * @returns whether it declares a `stateDir`
 */
function hasStateDirectory(hostPath: string): boolean {
  try {
    const parsed: unknown = JSON.parse(readFileSync(hostPath, "utf8"));
    return parsed !== null && typeof parsed === "object" && Object.hasOwn(parsed, "stateDir");
  } catch {
    return false;
  }
}
