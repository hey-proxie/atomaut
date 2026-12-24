/**
 * THE MOVE OF A FOLDER THAT OTHERS STILL NAME (HEY-280, ADR 0025): the tool home and the state directories took the tool's name, and live runs, git worktrees, queue entries and the update itself hold
 * absolute paths into the old ones. So a moved folder leaves a symbolic link at its old path, and every such path still reaches the same files.
 *
 * THE LINK IS PREPARED BESIDE THE FOLDER (`<old>.moved-link`) before the rename and renamed into place after it, so nothing recreates the old folder in between for longer than one rename takes, and a move that
 * is killed there leaves the prepared link, by which the next run knows to finish it.
 *
 * A FOLDER THAT IS NOT MOVED IS STILL FOUND: the release that runs next reads the new path, so a link there points back at the old folder. The next update reads that link as "not moved yet".
 *
 * NOTHING IS DELETED. When both folders stand and the old one holds only what a process with an old path wrote after the move, it is set aside inside the new one. Any other pair is left alone and said, because
 * merging two folders is not a guess to make.
 */
import { lstatSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { levelLine } from "../../lib/level-line.ts";
import { nameStamp } from "../write-atomic.ts";
import type { StandingFacts } from "./standing-facts.ts";

/** Where a line for the person goes. */
export type Warn = (line: string) => void;

/** A folder that took a new name: where it was and where it goes. */
export type FolderPaths = Readonly<{ old: string; next: string }>;

/** A folder to move, and what is known of an old one that stands beside the new one. */
export type MovableFolder = FolderPaths & Readonly<{
  /** What the folder is called in a warning, such as `tool home`. */
  what: string;
  /** Whether `dir` holds only what a process with an old path wrote after the move, so it is set aside. */
  isLeftover: (dir: string) => boolean;
  /** Whether `dir` is known to be written by an outside process, so it is left where it is without a word. */
  isWrittenOutside: (dir: string) => boolean;
}>;

/**
 * Move `folder` and leave a link at its old path, finishing first a move that was cut short. A folder that is not there, or has moved, is left as it is.
 * @param folder the folder to move
 * @param warn where a folder that was not moved is said
 * @param standing keeps a pair that stands from being said at every update; without it, it is said each time
 * @returns one line when something moved; none otherwise
 */
export function moveFolder(folder: MovableFolder, warn: Warn, standing: StandingFacts = sayEachTime): string[] {
  finishMove(folder, warn);
  standing(`pair:${folder.old}`, bothStandLine(folder), warn);
  if (hasMoved(folder)) return [];
  if (!standsAtNext(folder)) return moveWhole(folder, warn);
  return folder.isLeftover(folder.old) ? setAside(folder, warn) : [];
}

const sayEachTime: StandingFacts = (_key, line, say) => {
  if (line !== null) say(line);
};

/** What is said of a `folder` that stands at both paths for a person to merge, or null when that is not so. */
const bothStandLine = (folder: MovableFolder): string | null =>
  isStandingPair(folder) ? levelLine(`atomaut update: ${folder.old} and ${folder.next} are both there, so the ${folder.what} was not moved`, "info") : null;

/** Whether both paths of `folder` hold a folder of their own, which only a person can merge. */
export const isStandingPair = (folder: MovableFolder): boolean => !hasMoved(folder) && standsAtNext(folder) && !folder.isLeftover(folder.old) && !folder.isWrittenOutside(folder.old);

/**
 * Finish a move that was killed between the folder's rename and the link's. Nothing else moves, so it can be called before it is known whether the folder may.
 * @param folder the folder whose old path may lack its link
 * @param warn where a link that could not be made is said
 */
export function finishMove(folder: FolderPaths, warn: Warn): void {
  const finished = attempt(() => finishCutShort(folder));
  if (!finished.ok) warn(`atomaut update: the link at ${folder.old} was not made: ${messageOf(finished.error)}`);
}

/** Put the prepared link of `folder` in place when the folder it was made for has gone; drop one whose folder never left. */
function finishCutShort(folder: FolderPaths): void {
  const { old, next } = folder;
  const link = preparedLink(old);
  if (!isLinkTo(link, next)) return;
  if (isPresent(old) || !isPresent(next)) rmSync(link);
  else renameSync(link, old);
}

/** Move the whole `folder` to its new path; when it cannot be moved, say so on `warn`, leave it and link the new path to it. */
function moveWhole(folder: FolderPaths, warn: Warn): string[] {
  const { old, next } = folder;
  const moved = attempt(() => {
    if (isLinkTo(next, old)) rmSync(next);
    renameLeavingLink(folder, next);
  });
  if (moved.ok) return [`moved ${old} to ${next}`];
  warn(`atomaut update: ${old} was not moved to ${next}: ${messageOf(moved.error)}`);
  linkBackToOld(folder);
  return [];
}

/** Set what stands at the old path of `folder` aside in the new one, under a name of its own; a refusal is said on `warn`. */
function setAside(folder: FolderPaths, warn: Warn): string[] {
  const aside = asideIn(folder);
  const moved = attempt(() => renameLeavingLink(folder, aside));
  if (moved.ok) return [`set what was left in ${folder.old} aside in ${aside}`];
  warn(`atomaut update: what was left in ${folder.old} was not set aside in ${aside}: ${messageOf(moved.error)}`);
  return [];
}

/** Rename the old path of `folder` to `to`, with the link to the new one prepared beside it. A rename that is refused takes the prepared link away again. THROWS what the filesystem refuses. */
function renameLeavingLink(folder: FolderPaths, to: string): void {
  const link = preparedLink(folder.old);
  symlinkSync(folder.next, link, "dir");
  const renamed = attempt(() => renameSync(folder.old, to));
  if (!renamed.ok) {
    rmSync(link);
    throw renamed.error;
  }
  placeLink(folder, link);
}

/** Where the link that will stand at `old` is prepared. */
const preparedLink = (old: string): string => `${old}.moved-link`;

/**
 * Put the prepared `link` at the old path of `folder`. A live run can recreate the old folder in the moment since it was renamed, and a link cannot replace a folder: what the run wrote is set aside, and the
 * link tried once more. THROWS what the filesystem refuses.
 */
function placeLink(folder: FolderPaths, link: string): void {
  if (attempt(() => renameSync(link, folder.old)).ok) return;
  if (isPresent(folder.old)) renameSync(folder.old, asideIn(folder));
  renameSync(link, folder.old);
}

/** A name in the new path of `folder` for what is set aside from the old one. */
const asideIn = (folder: FolderPaths): string => join(folder.next, `left-in-old-${nameStamp()}`);

/**
 * Make a folder that was not moved reachable at its new path, when nothing is there: without it the release that runs next starts on an empty folder. A link the filesystem refuses is passed over, because
 * the caller has said already why the folder stayed.
 * @param folder the folder that stayed
 */
export function linkBackToOld(folder: FolderPaths): void {
  if (hasMoved(folder) || isPresent(folder.next)) return;
  attempt(() => symlinkSync(folder.old, folder.next, "dir"));
}

/** Whether a call of {@link moveFolder} would move something: the `folder` itself, or what was left at its old path. */
export const isWaitingToMove = (folder: MovableFolder): boolean => !hasMoved(folder) && (!standsAtNext(folder) || folder.isLeftover(folder.old));

/** Whether the `folder` moved and is there, so a path that names the old one can be written as the new one. */
export const standsMoved = (folder: FolderPaths): boolean => hasMoved(folder) && standsAtNext(folder);

/** Whether the `folder` is no longer at its old path: nothing is there, or only the link a move leaves. */
export const hasMoved = (folder: FolderPaths): boolean => !isPresent(folder.old) || isLinkTo(folder.old, folder.next);

/** Whether the new path of `folder` holds the folder itself: something is there, and it is not the link back to a folder that was not moved. */
const standsAtNext = (folder: FolderPaths): boolean => isPresent(folder.next) && !isLinkTo(folder.next, folder.old);

/** Whether `path` is a link whose own target, not what that target leads to, is `target`. */
function isLinkTo(path: string, target: string): boolean {
  const isLink = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  return isLink && resolve(dirname(path), readlinkSync(path)) === target;
}

/** Whether anything stands at `path`, a link that leads nowhere included. */
const isPresent = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
