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
 *
 * ONE LEFTOVER IS NOT A SECOND STATE TREE. The lab's `run-job.yml` spells `~/.cache/a11ign/lab-jobs` itself, so it recreates the old cache
 * directory after the move, and the gate reads its records there (HEY-213, `labJobRecordDirs()`). An old directory that holds nothing but
 * what such an outside writer puts there, or nothing at all, is left alone without a word (HEY-254). Any other entry still warns. The
 * exception can go once the playbook asks the tool where to write.
 */
import { existsSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";

/** One state directory the rename moved: the default a host that declares none read before, and the one it reads now. */
interface StateDirMove {
  old: string;
  next: string;
  /** The entries an outside process is known to write under `old` after the move; `old` holding only these is nothing to warn about. */
  writtenOutside: readonly string[];
}

const STATE_DIR_MOVES: readonly StateDirMove[] = [
  { old: ".cache/a11ign", next: ".cache/atomaut", writtenOutside: ["lab-jobs"] },
  { old: ".local/state/agent-org", next: ".local/state/atomaut", writtenOutside: [] },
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
  return STATE_DIR_MOVES.flatMap(({ old, next, writtenOutside }) =>
    movePair({ old: join(home, old), next: join(home, next), writtenOutside }, warn));
}

/**
 * Move one pair of directories: a directory that is not there moves nothing and says nothing; both standing is a refusal said and skipped,
 * because merging two state trees is not the migration's to guess at, unless the old one holds only what is `writtenOutside` (the lab's
 * `run-job.yml` recreating `lab-jobs`), which is skipped in silence; otherwise the old directory moves into the new one.
 * @param pair the directory to move, the one to move it into and the entries an outside process writes under the old one
 * @param warn where warnings go
 * @returns one line when it moved; none otherwise
 */
function movePair(pair: StateDirMove, warn: (line: string) => void): string[] {
  const { old, next, writtenOutside } = pair;
  if (!existsSync(old)) return [];
  if (existsSync(next)) {
    if (!holdsOnly(old, writtenOutside)) warn(`atomaut update: ${old} and ${next} are both there, so the state directory was not moved`);
    return [];
  }
  return moveStateDir(old, next, warn);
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
