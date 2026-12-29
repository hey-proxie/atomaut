// @ts-check
/**
 * What keeps a ticket's plan folder (`paths/`) to one plan (HEY-587): which of its files leave for `previous-plan/`, and whether the files just put in it may move any. `settlePlanFolder` (`plan-file-reading.ts`) moves them.
 */
import { basename } from "node:path";

import { isPlanFile } from "../plan-claims/current-plan.ts";
import type { FolderFiles, IsLatestClaim, SortedPlanFolder } from "./plan-folder.types.ts";

/** The last claim on each ticket's plan folder, by the ticket's folder. */
const claims = new Map<string, number>();

/**
 * Claim the plan folder of the ticket's folder `directory` for files about to be put in it. The answer says whether no later claim was made since: an earlier download that ends after a later one began knows less of what the
 * tracker holds than that one does, and must move nothing.
 * @param directory the ticket's folder
 */
export function claimPlanFolder(directory: string): IsLatestClaim {
  const claim = (claims.get(directory) ?? 0) + 1;
  claims.set(directory, claim);
  return () => claims.get(directory) === claim;
}

/**
 * What becomes of the files of a plan folder. Every plan file that is not the `current` one is superseded, and, unless `drops` is `"plans"`, every other file the ones just put there (`there`) do not name leaves too. PURE.
 * @param files the files just put in the folder, all the plain files on disk, the current plan, the pattern a plan file's title matches, and what may leave
 */
export function sortedPlanFolder(files: FolderFiles): SortedPlanFolder {
  const { there, onDisk, current, plan, drops = "all" } = files;
  const names = new Set(there.map((file) => basename(file)));
  const isSuperseded = (file: string): boolean => file !== current && isPlanFile(file, plan);
  const kept = [...there.filter((file) => !isSuperseded(file)), ...(names.has(basename(current)) ? [] : [current])];
  const isLeaving = (file: string): boolean => file !== current && !names.has(basename(file)) && (drops === "all" || isPlanFile(file, plan));
  return { kept, superseded: there.filter(isSuperseded), dropped: onDisk.filter(isLeaving) };
}
