// @ts-check
/**
 * THE STATE-DIRECTORY MOVE: the undeclared state directory took the tool's name, so the directory a host that declares no `stateDir` reads by
 * default moved from `~/.cache/a11ign` to `~/.cache/atomaut`. This moves the old directory into the new one, so that host keeps the state it had.
 *
 * IT IS GATED ON THE HOST FILE. A host that DECLARES a `stateDir` reads that directory and not the default, so there is no state here to move, and
 * moving `~/.cache/a11ign` could strand a host that declares the old default by name. Such a host is skipped and nothing is moved; a host file that
 * is absent or cannot be read declares none, and its state moves.
 *
 * IT IS IDEMPOTENT, judged by the directories and not by what is loaded: a second run finds the old directory gone and moves nothing. When both
 * directories are there, neither is touched and `warn` says so, because merging two state trees is not this migration's to guess at.
 */
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";

/** The default state directory a host that declares none read before the rename. */
const OLD_STATE_DIR = ".cache/a11ign";

/** The default state directory a host that declares none reads now. */
const NEW_STATE_DIR = ".cache/atomaut";

/**
 * Move the old default state directory into the new one, for a host that declares no `stateDir`.
 * @param seams the home to move under, the host file to gate on and where warnings go
 * @param seams.home the machine's home the state directories sit under
 * @param seams.hostPath the host file whose `stateDir` the gate reads
 * @param seams.warn where warnings go
 * @returns one line when a directory moved; none otherwise
 */
export function migrateStateDirs(seams: { home: string, hostPath: string, warn: (line: string) => void }): string[] {
  const { home, hostPath, warn } = seams;
  if (declaresStateDir(hostPath)) return [];
  const oldDir = join(home, OLD_STATE_DIR);
  const newDir = join(home, NEW_STATE_DIR);
  if (!existsSync(oldDir)) return [];
  if (existsSync(newDir)) {
    warn(`atomaut update: ${oldDir} and ${newDir} are both there, so the state directory was not moved`);
    return [];
  }
  return moveStateDir(oldDir, newDir, warn);
}

/**
 * Rename the old directory into the new one, saying on `warn` what could not be moved.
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
