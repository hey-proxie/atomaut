/** Where one ticket is worked: its throwaway folder, the places in it, and the tree the worker leaves. */
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";

import type { EvalPlace, PlaceFailure } from "../readings/run-eval.types.ts";
import { firstLine } from "./command-line.ts";
import type { EvalEntry } from "./set.types.ts";
import type { Place } from "./worker.types.ts";

/**
 * The repository's name without its owner, which is the clone's name in the brief, as the host's `clones` name it. PURE.
 * @param repository the repository, as `owner/name`
 */
export const nameOf = (repository: string): string => repository.replace(/^[^/]+\//, "");

/**
 * The tree the worker left: its worktree under the folder, or the clone itself when it made none.
 * @param place the ticket's places
 * @param repository the repository, as `owner/name`
 */
export const treeOf = (place: Place, repository: string): string => (existsSync(join(place.folder, nameOf(repository))) ? join(place.folder, nameOf(repository)) : place.clones[nameOf(repository)]);

/**
 * The ticket's throwaway folder and the places in it, or why its folder could not be made.
 * @param entry the ticket and its repository
 * @param workDirectory the directory the folder is made under
 */
export function placeOrFailure(entry: EvalEntry, workDirectory: string): EvalPlace | PlaceFailure {
  try {
    return placeFor(entry, workDirectory);
  } catch (error) {
    return { failure: firstLine(error) };
  }
}

/**
 * The ticket's throwaway folder and the places in it.
 * @param entry the ticket and its repository
 * @param workDirectory the directory the folder is made under
 */
function placeFor(entry: EvalEntry, workDirectory: string): EvalPlace {
  const directory = mkdtempSync(join(workDirectory, `${entry.ticket}-`));
  const place = { dir: directory, folder: join(directory, "folder"), ticketDir: join(directory, "ticket"), clones: { [nameOf(entry.repo)]: join(directory, "clone") }, standIns: join(directory, "bin"),
    origin: join(directory, "origin.git"), record: join(directory, "record"), ghConfig: join(directory, "gh-config"), noHost: join(directory, "no-host.json") };
  for (const made of [place.folder, place.ticketDir, place.ghConfig]) mkdirSync(made, { recursive: true });
  return place;
}
