// @ts-check
/**
 * THE TOOL-HOME MOVE: the tool's home directory took the tool's name, so an install's home moved from `~/.agent-org` to `~/.atomaut`. This
 * moves the old home into the new one, so that install keeps the tool mirror and its releases under `tool/`, its logs, its profiles and the
 * host file's pointer.
 *
 * THE MOVE ITSELF IS `folder-move.ts`'s, judged by the directories and not by what is loaded: the old path keeps a link to the new home, so the
 * update that is running, which holds the old path, still reaches it. It reads the directories directly and not through the resolver, so a shell
 * whose `ATOMAUT_HOME` still names the old home does not hold the move back. An update of before HEY-280 recreated the old home after the move,
 * with only its status files in it (`WRITTEN_AFTER_THE_MOVE`): that is set aside in the new home, and any other pair of homes is left alone.
 *
 * IT FOLLOWS THE HOME'S REFERENCES: the host file's pointer (`host-file`) is rewritten when it recorded a path inside the old home, and the
 * `atomaut` command in `binDir` is re-rendered against the new home, because that command bakes the home's path in at install time and an
 * update never rewrites it -- left stale it would run a home that is no longer there. Both are looked at on every update, so a move that was
 * killed before them is finished by the next one.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import { attempt } from "../../lib/attempt.ts";
import { hasMoved, moveFolder, isMovedAndPresent } from "../migration/folder-move.ts";
import type { MovableFolder, Warn } from "../migration/index.types.ts";
import { standingFacts, standingFactsPath } from "../migration/standing-facts.ts";
import { shimTextFor, writeLauncher } from "../shell-command/launcher.ts";
import { writeAtomic } from "../write-atomic.ts";

export const OLD_HOME = ".agent-org";
export const NEW_HOME = ".atomaut";
const SHIM_NAME = "atomaut";
const POINTER_NAME = "host-file";
/** What an update that held the old home's path wrote there after the move (HEY-280). */
const WRITTEN_AFTER_THE_MOVE: readonly string[] = ["update-status.json", "herdr-status.json", "logs"];
const RE_ROOTED_NAMES = ["ATOMAUT_HOME", "ATOMAUT_HOST"] as const;

/**
 * The environment as it stands after the home move: when its `ATOMAUT_HOME` or `ATOMAUT_HOST` named the old home or a path inside it by an
 * absolute path and that home has moved, the named path stands under the new home, so the units an update writes from it name where the
 * tool and its host file stand and not the home that is no longer there.
 * @param env the environment the install runs under
 * @param home the machine's home the tool homes sit under
 * @returns the environment as it stands now
 */
export function envAfterHomeMove(env: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const rooted: Record<string, string> = {};
  for (const name of RE_ROOTED_NAMES) {
    const stood = stoodUnderNewHome(env[name], home);
    if (stood !== null) rooted[name] = stood;
  }
  return Object.keys(rooted).length === 0 ? env : { ...env, ...rooted };
}

/**
 * A name's value as it stands under the new home when it named the old home or a path inside it and that home has moved.
 * @param named the value the environment holds for the name, when it holds one
 * @param home the machine's home the tool homes sit under
 * @returns the value under the new home, or null when the name held no path into the old home
 */
function stoodUnderNewHome(named: string | undefined, home: string): string | null {
  if (named === undefined) return null;
  const stood = pathAfterHomeMove(named, home);
  return stood === named ? null : stood;
}

/**
 * A path as it stands after the home move: when it sits inside the old home -- or is the old home -- and that home has moved, the move
 * carried it, so it stands at the same place under the new home. A path outside the old home never moved, and one a refused move left
 * standing in the old home is still where it was, so it is what it is.
 * @param path the path the install names
 * @param home the machine's home the tool homes sit under
 * @returns the path as it stands now
 */
export function pathAfterHomeMove(path: string, home: string): string {
  const { old, next } = toolHomePaths(home);
  if (path !== old && !path.startsWith(`${old}${sep}`)) return path;
  return hasMoved({ old, next }) ? join(next, path.slice(old.length + 1)) : path;
}

/**
 * The host file an update from before the tool's variables were renamed works on. Such an update names it in a variable this release does not read, so `hostPath` is the default in the new home, which is not
 * there yet: the file is where the old home's pointer says, or in the old home.
 * @param hostPath the host file as this release resolves it
 * @param home the machine's home the tool homes sit under
 */
export function hostFileBeforeHomeMove(hostPath: string, home: string): string {
  const { old, next } = toolHomePaths(home);
  if (hostPath !== join(next, "host.json") || existsSync(hostPath) || hasMoved({ old, next })) return hostPath;
  const recorded = attempt(() => readFileSync(join(old, POINTER_NAME), "utf8").trim());
  return recorded.ok && isAbsolute(recorded.value) ? recorded.value : join(old, "host.json");
}

/**
 * The tool's home under its old name and its new one.
 * @param home the machine's home the tool homes sit under
 */
export const toolHomePaths = (home: string) => ({ old: join(home, OLD_HOME), next: join(home, NEW_HOME) });

/**
 * The tool home as a folder to move.
 * @param home the machine's home the tool homes sit under
 */
export const toolHomeFolder = (home: string): MovableFolder => ({ ...toolHomePaths(home), what: "tool home", isLeftover: holdsOnlyWhatAnUpdateWrote, isWrittenOutside: () => false });

/** Whether `dir` holds nothing but what an update wrote there after the move. One that cannot be listed may hold anything. */
function holdsOnlyWhatAnUpdateWrote(dir: string): boolean {
  const listed = attempt(() => readdirSync(dir));
  return listed.ok && listed.value.every((entry) => WRITTEN_AFTER_THE_MOVE.includes(entry));
}

/**
 * Move the tool's old home into the new one, following the references that name the old one.
 * @param seams the home to move under, the bin directory whose command to re-point and where warnings go
 * @param seams.home the machine's home the tool homes sit under
 * @param seams.binDir the directory holding the `atomaut` command
 * @param seams.warn where warnings go
 * @returns one line per thing that moved or was re-pointed; none otherwise
 */
export function migrateToolHome(seams: { home: string, binDir: string, warn: Warn }): string[] {
  const { home, binDir, warn } = seams;
  const folder = toolHomeFolder(home);
  const moved = moveFolder(folder, warn, standingFacts(standingFactsPath(home)));
  if (!isMovedAndPresent(folder)) return moved;
  const { old: oldDir, next: newDir } = folder;
  return [...moved, ...repointHostFile(oldDir, newDir, warn), ...reshapeShim({ oldDir, newDir, binDir, warn })];
}

/**
 * Rewrite the host file's pointer when it recorded a path inside the old home, saying on `warn` a rewrite the filesystem refuses.
 * @param oldDir the home that moved away
 * @param newDir the home that moved in
 * @param warn where warnings go
 * @returns one line when the pointer was rewritten; none otherwise
 */
function repointHostFile(oldDir: string, newDir: string, warn: (line: string) => void): string[] {
  try {
    return repointedLines(oldDir, newDir);
  } catch (cause) {
    warn(`atomaut update: the host file's pointer was not rewritten: ${(cause as Error).message}`);
    return [];
  }
}

/**
 * The host file's pointer in `newDir`, rewritten to name the moved home when it recorded a path inside the old home; empty when there is no
 * pointer or it names a path outside the old home.
 * @param oldDir the home that moved away
 * @param newDir the home that moved in
 * @returns one line when the pointer was rewritten; none otherwise
 */
function repointedLines(oldDir: string, newDir: string): string[] {
  const pointer = join(newDir, POINTER_NAME);
  if (!existsSync(pointer)) return [];
  const recorded = readFileSync(pointer, "utf8").trim();
  if (!recorded.startsWith(`${oldDir}${sep}`)) return [];
  const next = join(newDir, recorded.slice(oldDir.length + 1));
  writeAtomic(pointer, `${next}\n`, statSync(pointer).mode & 0o777);
  return [`pointed ${pointer} at ${next}`];
}

/**
 * Re-render the `atomaut` command against the new home when the command on disk is the one written for the old home, saying on `warn` a
 * rewrite the filesystem refuses.
 * @param seams the old home, the new home, the bin directory and where warnings go
 * @param seams.oldDir the home that moved away
 * @param seams.newDir the home that moved in
 * @param seams.binDir the directory holding the command
 * @param seams.warn where warnings go
 * @returns one line when the command was re-pointed; none otherwise
 */
function reshapeShim(seams: { oldDir: string, newDir: string, binDir: string, warn: (line: string) => void }): string[] {
  try {
    return reshapedLines(seams);
  } catch (cause) {
    seams.warn(`atomaut update: the atomaut command was not re-pointed: ${(cause as Error).message}`);
    return [];
  }
}

/**
 * The `atomaut` command re-rendered against the new home, when the one on disk bakes the old home's path in; empty when there is no command
 * or it was written for another home.
 * @param seams the old home, the new home and the bin directory
 * @param seams.oldDir the home that moved away
 * @param seams.newDir the home that moved in
 * @param seams.binDir the directory holding the command
 * @returns one line when the command was re-pointed; none otherwise
 */
function reshapedLines(seams: { oldDir: string, newDir: string, binDir: string }): string[] {
  const { oldDir, newDir, binDir } = seams;
  const shim = join(binDir, SHIM_NAME);
  const newTool = join(newDir, "tool");
  if (!existsSync(shim)) return [];
  const text = readFileSync(shim, "utf8");
  if (!text.includes(`ATOMAUT_HOME='${oldDir}'`)) return [];
  writeLauncher(shim, shimTextFor(newTool));
  return [`pointed ${shim} at ${newTool}`];
}
