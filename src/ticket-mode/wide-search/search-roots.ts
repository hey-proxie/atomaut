/**
 * The folders of this host that no run's search may start at or above (HEY-482), from the host file's settings, and the copy of them the hook reads beside a run's outcome file.
 *
 * @module
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import type { TicketSettings } from "../settings/index.types.ts";
import { SEARCH_ROOTS_FILE } from "../worker-files/run-file-names.ts";
import type { SearchRoots, SearchRootsRead } from "./wide-search.types.ts";

/** The folders under `home` guarded on any host, whatever its file names. */
const userFolders = (home: string): string[] => [home, join(home, ".cache"), join(home, ".local", "share")];

/**
 * The guarded folders of the host whose file gives `settings`. PURE.
 * @param settings the clones, the worktree root and the state directory
 * @param home the account's home folder
 */
export function searchRootsOf(settings: Pick<TicketSettings, "clones" | "worktreeRoot" | "stateDir">, home: string = homedir()): SearchRoots {
  const clones = Object.values(settings.clones);
  const ticketsDirectory = join(settings.stateDir, "tickets");
  const siblings = [...new Set([...clones.map((clone) => dirname(clone)), settings.worktreeRoot, ticketsDirectory])];
  const writers = [join(settings.worktreeRoot, "writer"), join(ticketsDirectory, "writer")];
  return { home, guarded: [...userFolders(home), ...siblings, ...writers], siblings, clones, worktreeRoot: settings.worktreeRoot, ticketsDirectory };
}

/** What is guarded when the board left no copy: the `home` folder and its caches. PURE. */
export const defaultSearchRoots = (home: string = homedir()): SearchRoots => ({ home, guarded: userFolders(home), siblings: [], clones: [] });

/**
 * The guarded folders from the board's copy in `ticketDirectory`. A missing copy (a run started before the release) gives the default ones silently, and one that cannot be read says so.
 * @param ticketDirectory the run's ticket folder
 */
export function searchRootsIn(ticketDirectory: string): SearchRootsRead {
  const file = join(ticketDirectory, SEARCH_ROOTS_FILE);
  try {
    return { roots: rootsIn(JSON.parse(readFileSync(file, "utf8")) as unknown) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { roots: defaultSearchRoots() };
    return { roots: defaultSearchRoots(), note: `ticket:hook: could not read ${file}, so only searches of the home folder and its caches are refused.` };
  }
}

/** The `copy`'s content as the guarded folders, or a THROW when it is not them. */
function rootsIn(copy: unknown): SearchRoots {
  const roots = copy as Partial<SearchRoots> | undefined;
  const lists = [roots?.guarded, roots?.siblings, roots?.clones];
  if (typeof roots?.home !== "string" || lists.some((list) => !isPathList(list))) throw new Error("not the guarded folders");
  return roots as SearchRoots;
}

function isPathList(list: unknown): boolean {
  return Array.isArray(list) && list.every((path) => typeof path === "string");
}
