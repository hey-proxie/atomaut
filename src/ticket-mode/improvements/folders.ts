/**
 * The folders of the proposals, `<stateDir>/tickets/improvements/<id>/` (HEY-642), and the lock that lets one attempt be under way on a host. A folder is removed after 180 days, and the work
 * folder of an attempt that was killed, by the next `atomaut improve` command. The ledger stays, or an old failure would be repeated.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { acquireLock, ListenerLockHeldError } from "../../messaging/listen/listener-lock.ts";
import { removeTree } from "../../ticket-eval/run/leftovers.ts";
import { DAY_MS } from "../retro-figures/record.ts";
import type { Release } from "./folders.types.ts";
import { ledgerPath } from "./ledger.ts";

export const KEPT_MS = 180 * DAY_MS;
/** Where an attempt's clone goes, inside its folder, until the attempt ends. */
export const WORK_DIR = "work";

export const improvementsDirectory = (stateDirectory: string): string => dirname(ledgerPath(stateDirectory));

/** Makes the folder of the attempt `id` under `stateDirectory`, readable by its owner only. */
export function makeFolder(stateDirectory: string, id: string): string {
  const folder = join(improvementsDirectory(stateDirectory), id);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

export const removeFolder = (folder: string): void => removeTree(folder);

/** Removes what is over under `stateDirectory`: the folders older than {@link KEPT_MS} at `now`, and the work folders no attempt under way owns. It writes nothing when there is nothing to remove. */
export function tidyFolders(stateDirectory: string, now: number): void {
  if (overIn(stateDirectory, now).length === 0) return;
  const release = releaseUnlessUnderWay(stateDirectory);
  if (release !== null) removeOver(stateDirectory, now, release);
}

/** Removes what is over at `now` under `stateDirectory` while the lock is held, then gives it up with `release`. */
function removeOver(stateDirectory: string, now: number, release: Release): void {
  try {
    for (const path of overIn(stateDirectory, now)) removeTree(path);
  } finally {
    release();
  }
}

function releaseUnlessUnderWay(stateDirectory: string): Release | null {
  try {
    return lockAttempt(stateDirectory);
  } catch (error) {
    if ((error as Error).cause instanceof ListenerLockHeldError) return null;
    throw error;
  }
}

/** Takes the lock of the one attempt under way under `stateDirectory`, and answers what releases it. THROWS while a living process holds it. */
export function lockAttempt(stateDirectory: string): Release {
  try {
    return acquireLock(join(improvementsDirectory(stateDirectory), "attempt.lock")).release;
  } catch (error) {
    if (!(error instanceof ListenerLockHeldError)) throw error;
    throw new Error(`another attempt is under way (pid ${error.holder})`, { cause: error });
  }
}

function overIn(stateDirectory: string, now: number): string[] {
  const directory = improvementsDirectory(stateDirectory);
  if (!existsSync(directory)) return [];
  const folders = readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => join(directory, name));
  return folders.flatMap((folder) => (now - modifiedAt(folder, now) > KEPT_MS ? [folder] : [join(folder, WORK_DIR)].filter((work) => existsSync(work))));
}

/** When `folder` was last changed, in milliseconds; `now` for one an attempt under way has removed since it was listed. */
export const modifiedAt = (folder: string, now: number): number => statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? now;

/** Removes the work folder of `folder`. */
export const removeWork = (folder: string): void => rmSync(join(folder, WORK_DIR), { recursive: true, force: true });
