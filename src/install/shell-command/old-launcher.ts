/**
 * The launcher under the tool's old name, `agent-org` in the person's bin directory (HEY-280). `atomaut` took its place, and nothing removed it: after the tool home moved it ran a file that was gone.
 *
 * A RUN STARTED ON A RELEASE THAT SHIPPED IT STILL NEEDS IT, because that run's brief names the command. So it stays while the queue holds such a run, or cannot be read, and the next update looks again.
 */
import { existsSync, lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { Warn } from "../migration/index.types.ts";

const OLD_NAME = "agent-org";
const NEW_NAME = "atomaut";

/** What says whether the old launcher can go: where it is, the homes the tool has had, and the version folders the queue's runs hold, or null when the queue cannot be read. */
type OldLauncher = Readonly<{ binDir: string; toolHomes: readonly string[]; toolRootsInUse: () => readonly string[] | null }>;

/**
 * Remove the `agent-org` command when it is the tool's own, `atomaut` stands beside it and no run needs it.
 * @param launcher where it is and what may still need it
 * @param warn where a launcher that could not be removed is said
 * @returns one line when it was removed; none otherwise
 */
export function removeOldLauncher(launcher: OldLauncher, warn: Warn): string[] {
  const path = join(launcher.binDir, OLD_NAME);
  const removed = attempt(() => removeWhenReplaced(path, launcher));
  if (removed.ok) return removed.value;
  warn(`atomaut update: ${path} was not removed: ${messageOf(removed.error)}`);
  return [];
}

/** The line for the launcher at `path` once it is removed, or none when `launcher` says it stays. THROWS what the filesystem refuses. */
function removeWhenReplaced(path: string, launcher: OldLauncher): string[] {
  const isReplaced = isOwnLauncher(path, launcher.toolHomes) && existsSync(join(launcher.binDir, NEW_NAME));
  if (!isReplaced || isNeeded(launcher.toolRootsInUse())) return [];
  rmSync(path);
  return [`removed ${path}, which ${NEW_NAME} replaces`];
}

/** Whether the file at `path` runs the tool's `src/bin.ts` under one of `toolHomes`. A link is another program's, whatever it leads to. */
function isOwnLauncher(path: string, toolHomes: readonly string[]): boolean {
  if (!(lstatSync(path, { throwIfNoEntry: false })?.isFile() ?? false)) return false;
  const runs = readFileSync(path, "utf8").split("\n").filter((line) => line.startsWith("exec ") && line.includes("/src/bin.ts"));
  return runs.some((line) => toolHomes.some((home) => line.includes(`${home}/tool/`)));
}

/** Whether a run holds a version folder, one of `roots`, that shipped the old command; so when that is not known. */
const isNeeded = (roots: readonly string[] | null): boolean => roots === null || roots.some((root) => existsSync(join(root, "host", OLD_NAME)));
