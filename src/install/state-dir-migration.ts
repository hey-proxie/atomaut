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
 * IT IS IDEMPOTENT, judged by the directories and not by what is loaded: a second run finds the old directories gone and moves nothing. When
 * both directories of a pair are there, that pair is untouched and `warn` says so, because merging two state trees is not this migration's
 * to guess at; one pair moving never holds the other back.
 */
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";

/** The default state directories a host that declares none read before the rename, each with the one it reads now. */
const STATE_DIR_MOVES: readonly (readonly [string, string])[] = [
  [".cache/a11ign", ".cache/atomaut"],
  [".local/state/agent-org", ".local/state/atomaut"],
];

/**
 * Move the old default state directories into the new ones, for a host that declares no `stateDir`.
 * @param seams the home to move under, the host file to gate on and where warnings go
 * @param seams.home the machine's home the state directories sit under
 * @param seams.hostPath the host file whose `stateDir` the gate reads
 * @param seams.warn where warnings go
 * @returns one line per directory that moved; none otherwise
 */
export function migrateStateDirs(seams: { home: string, hostPath: string, warn: (line: string) => void }): string[] {
  const { home, hostPath, warn } = seams;
  if (declaresStateDir(hostPath)) return [];
  return STATE_DIR_MOVES.flatMap(([old, next]) => movePair(join(home, old), join(home, next), warn));
}

/**
 * Move one pair of directories: a directory that is not there moves nothing and says nothing; both standing is a refusal said and skipped,
 * because merging two state trees is not the migration's to guess at; otherwise the old directory moves into the new one.
 * @param oldDir the directory to move
 * @param newDir the directory to move it into
 * @param warn where warnings go
 * @returns one line when it moved; none otherwise
 */
function movePair(oldDir: string, newDir: string, warn: (line: string) => void): string[] {
  if (!existsSync(oldDir)) return [];
  if (existsSync(newDir)) {
    warn(`atomaut update: ${oldDir} and ${newDir} are both there, so the state directory was not moved`);
    return [];
  }
  return moveStateDir(oldDir, newDir, warn);
}

/**
 * Rename the old directory into the new one, saying on `warn` the refusal a rename the filesystem gives: the old directory stands.
 * @param oldDir the directory to move
 * @param newDir the directory to move it into
 * @param warn where warnings go
 * @returns one line when it moved; none when it could not
 */
function moveStateDir(oldDir: string, newDir: string, warn: (line: string) => void): string[] {
  try {
    renameSync(oldDir, newDir);
    return [`moved ${oldDir} to ${newDir}`];
  } catch (cause) {
    warn(`atomaut update: ${oldDir} was not moved to ${newDir}: ${(cause as Error).message}`);
    return [];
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
