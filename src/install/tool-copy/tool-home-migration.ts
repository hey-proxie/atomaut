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
import { hasMoved, isMovedAndPresent, moveFolder } from "../migration/folder-move.ts";
import type { MovableFolder, Warn } from "../migration/index.types.ts";
import { standingFacts, standingFactsPath } from "../migration/standing-facts.ts";
import { shimTextFor, writeLauncher } from "../shell-command/launcher.ts";
import { writeAtomic } from "../write-atomic.ts";
import type { HomeMoveSeams, ShimPaths, ShimSeams } from "./tool-home-migration.types.ts";

export const OLD_HOME = ".agent-org";
export const NEW_HOME = ".atomaut";
const SHIM_NAME = "atomaut";
const POINTER_NAME = "host-file";
/** What an update that held the old home's path wrote there after the move (HEY-280). */
const WRITTEN_AFTER_THE_MOVE: ReadonlySet<string> = new Set(["update-status.json", "herdr-status.json", "logs"]);
const RE_ROOTED_NAMES = ["ATOMAUT_HOME", "ATOMAUT_HOST"] as const;

/**
 * The environment as it stands after the home move: when its `ATOMAUT_HOME` or `ATOMAUT_HOST` named the old home or a path inside it by an
 * absolute path and that home has moved, the named path stands under the new home, so the units an update writes from it name where the
 * tool and its host file stand and not the home that is no longer there.
 * @param environment the environment the install runs under
 * @param home the machine's home the tool homes sit under
 * @returns the environment as it stands now
 */
export function environmentAfterHomeMove(environment: NodeJS.ProcessEnv, home: string): NodeJS.ProcessEnv {
  const rooted: Record<string, string> = {};
  for (const name of RE_ROOTED_NAMES) {
    const stood = stoodUnderNewHome(environment[name], home);
    if (stood !== null) rooted[name] = stood;
  }
  return Object.keys(rooted).length === 0 ? environment : { ...environment, ...rooted };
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
export const toolHomeFolder = (home: string): MovableFolder => ({ ...toolHomePaths(home), what: "tool home", isLeftover: hasOnlyWhatAnUpdateWrote, isWrittenOutside: () => false });

/** Whether `directory` holds nothing but what an update wrote there after the move. One that cannot be listed may hold anything. */
function hasOnlyWhatAnUpdateWrote(directory: string): boolean {
  const listed = attempt(() => readdirSync(directory));
  return listed.ok && listed.value.every((entry) => WRITTEN_AFTER_THE_MOVE.has(entry));
}

/**
 * Move the tool's old home into the new one, following the references that name the old one.
 * @param seams the home to move under, the bin directory whose command to re-point and where warnings go
 * @param seams.home the machine's home the tool homes sit under
 * @param seams.binDir the directory holding the `atomaut` command
 * @param seams.warn where warnings go
 * @returns one line per thing that moved or was re-pointed; none otherwise
 */
export function migrateToolHome(seams: HomeMoveSeams): string[] {
  const { home, binDir, warn } = seams;
  const folder = toolHomeFolder(home);
  const moved = moveFolder(folder, warn, standingFacts(standingFactsPath(home)));
  if (!isMovedAndPresent(folder)) return moved;
  const { old: oldDirectory, next: newDirectory } = folder;
  return [...moved, ...repointHostFile(oldDirectory, newDirectory, warn), ...reshapeShim({ oldDir: oldDirectory, newDir: newDirectory, binDir, warn })];
}

/**
 * Rewrite the host file's pointer when it recorded a path inside the old home, saying on `warn` a rewrite the filesystem refuses.
 * @param oldDirectory the home that moved away
 * @param newDirectory the home that moved in
 * @param warn where warnings go
 * @returns one line when the pointer was rewritten; none otherwise
 */
function repointHostFile(oldDirectory: string, newDirectory: string, warn: Warn): string[] {
  try {
    return repointedLines(oldDirectory, newDirectory);
  } catch (error) {
    warn(`atomaut update: the host file's pointer was not rewritten: ${(error as Error).message}`);
    return [];
  }
}

/**
 * The host file's pointer in `newDirectory`, rewritten to name the moved home when it recorded a path inside the old home; empty when there is no
 * pointer or it names a path outside the old home.
 * @param oldDirectory the home that moved away
 * @param newDirectory the home that moved in
 * @returns one line when the pointer was rewritten; none otherwise
 */
function repointedLines(oldDirectory: string, newDirectory: string): string[] {
  const pointer = join(newDirectory, POINTER_NAME);
  if (!existsSync(pointer)) return [];
  const recorded = readFileSync(pointer, "utf8").trim();
  if (!recorded.startsWith(`${oldDirectory}${sep}`)) return [];
  const next = join(newDirectory, recorded.slice(oldDirectory.length + 1));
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
function reshapeShim(seams: ShimSeams): string[] {
  try {
    return reshapedLines(seams);
  } catch (error) {
    seams.warn(`atomaut update: the atomaut command was not re-pointed: ${(error as Error).message}`);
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
function reshapedLines(seams: ShimPaths): string[] {
  const { oldDir, newDir, binDir } = seams;
  const shim = join(binDir, SHIM_NAME);
  if (!existsSync(shim)) return [];
  const newTool = join(newDir, "tool");
  const text = readFileSync(shim, "utf8");
  if (!text.includes(`ATOMAUT_HOME='${oldDir}'`)) return [];
  writeLauncher(shim, shimTextFor(newTool));
  return [`pointed ${shim} at ${newTool}`];
}
