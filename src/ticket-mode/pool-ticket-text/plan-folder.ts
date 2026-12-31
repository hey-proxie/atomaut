// @ts-check
/**
 * What keeps a ticket's plan folder (`paths/`) to one plan (HEY-587): which of its files leave for `previous-plan/`, and whether the files just put in it may move any. `settlePlanFolder` (`plan-files.ts`) moves them.
 */
import { basename } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { isPlanFile } from "../plan-claims/current-plan.ts";
import type { FolderFiles, FolderWork, IsLatestClaim, SortedPlanFolder } from "./plan-folder.types.ts";

/** The last claim on each ticket's plan folder, by the ticket's folder. */
const claims = new Map<string, number>();

/** The last turn asked for in each ticket's plan folder, by the ticket's folder. */
const turns = new Map<string, Promise<unknown>>();

/**
 * Run `work` once every earlier turn in the plan folder of the ticket's folder `directory` has ended: a listing of the folder and the reads of what it names, or a settle's moves. Neither waits on the disk on the board's thread, so
 * without turns a settle could move a file a reader has listed and not yet read, and that reader would say a sound plan cannot be read (HEY-631). `work` must neither ask for a turn of its own folder nor claim it: both wait for this one.
 * @param directory the ticket's folder
 * @param work what is done in the folder
 */
export function inPlanFolder<T>(directory: string, work: FolderWork<T>): Promise<T> {
  const turn = afterTurn(turns.get(directory), work);
  turns.set(directory, turn);
  return turn;
}

/** `work`, once the turn `before` it has ended, however it did: a failure is its own asker's. */
async function afterTurn<T>(before: Promise<unknown> | undefined, work: FolderWork<T>): Promise<T> {
  await attemptAsync(async () => before);
  return work();
}

/**
 * Claim the plan folder of the ticket's folder `directory` for files about to be put in it. The answer says whether no later claim was made since: an earlier download that ends after a later one began knows less of what the
 * tracker holds than that one does, and must move nothing. It comes once the turn under way in the folder has ended, so a rename started in it cannot carry off a file put there after this claim (HEY-631). A turn that fails is its own asker's, and fails no claim.
 * @param directory the ticket's folder
 */
export async function claimPlanFolder(directory: string): Promise<IsLatestClaim> {
  const claim = (claims.get(directory) ?? 0) + 1;
  claims.set(directory, claim);
  await attemptAsync(async () => turns.get(directory));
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
