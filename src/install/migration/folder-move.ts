/**
 * THE MOVE OF A FOLDER THAT OTHERS STILL NAME (HEY-280, ADR 0025): the tool home and the state directories took the tool's name, and live runs, git worktrees, queue entries and the update itself hold
 * absolute paths into the old ones. So a moved folder leaves a symbolic link at its old path, and every such path still reaches the same files.
 *
 * THE LINK IS PREPARED BESIDE THE FOLDER (`<old>.moved-link`) before the rename, and a move that is killed before the link is at the old path leaves the prepared one, by which the next run knows to finish it. The
 * link at the old path is MADE, not renamed there: a rename would replace a file a live run has written in the meantime, where making a link is refused and the file is set aside (HEY-569).
 *
 * A MOVE TO THE NEW PATH REPLACES NO FILE either: a new release can write there after it was found empty. A file is linked at its new path, which is refused when one is there, and only then taken from the
 * old one; refused, it is set aside like any other old copy. A folder is renamed, which replaces nothing but an empty folder (HEY-569).
 *
 * A FOLDER THAT IS NOT MOVED IS STILL FOUND: the release that runs next reads the new path, so a link there points back at the old folder. The next update reads that link as "not moved yet".
 *
 * NOTHING IS DELETED. When both folders stand and the old one holds only what a process with an old path wrote after the move, it is set aside inside the new one. Any other pair is left alone and said, because
 * merging two folders is not a guess to make.
 *
 * A state directory's ENTRIES move the same way, one at a time (HEY-569), and an entry may be a file, so what is set aside of one goes beside it.
 */
import { linkSync, lstatSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { attempt, messageOf } from "../../lib/attempt.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import { nameStamp } from "../write-atomic.ts";
import type { FolderPaths, TakeAway } from "./folder-move.types.ts";
import type { MovableFolder, Warn } from "./index.types.ts";
import type { StandingFacts } from "./standing-facts.types.ts";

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
  if (!isPresentAtNext(folder)) return moveWhole(folder, warn);
  return folder.isLeftover(folder.old) ? setAside(folder, warn) : [];
}

const sayEachTime: StandingFacts = (_key, line, say) => {
  if (line !== null) say(line);
};

/** What is said of a `folder` that stands at both paths for a person to merge, or null when that is not so. */
const bothStandLine = (folder: MovableFolder): string | null =>
  isStandingPair(folder) ? levelLine(`atomaut update: ${folder.old} and ${folder.next} are both there, so the ${folder.what} was not moved`, "info") : null;

/** Whether both paths of `folder` hold a folder of their own, which only a person can merge. */
export const isStandingPair = (folder: MovableFolder): boolean => !hasMoved(folder) && isPresentAtNext(folder) && !folder.isLeftover(folder.old) && !folder.isWrittenOutside(folder.old);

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
  if (isSecondName(old, next)) drop(old);
  if (!isPresent(old) && isPresent(next)) makeLink(next, old);
  drop(link);
}

/**
 * Move the whole `folder` to its new path; one that has been written there since, and is a leftover, is set aside instead. When it cannot be moved, say so on `warn`, leave it and link the new path to it.
 */
export function moveWhole(folder: MovableFolder, warn: Warn): string[] {
  const { old, next } = folder;
  const moved = attempt(() => {
    if (isLinkTo(next, old)) drop(next);
    renameLeavingLink(folder, () => moveWithoutReplacing(folder));
  });
  if (moved.ok) return [`moved ${old} to ${next}`];
  if (isPresentAtNext(folder) && folder.isLeftover(old)) return setAside(folder, warn);
  warn(`atomaut update: ${old} was not moved to ${next}: ${messageOf(moved.error)}`);
  linkBackToOld(folder);
  return [];
}

/** Set what stands at the old path of `folder` aside in the new one, under a name of its own; a refusal is said on `warn`. */
function setAside(folder: MovableFolder, warn: Warn): string[] {
  const aside = asidePathOf(folder);
  const moved = attempt(() => renameLeavingLink(folder, () => renameSync(folder.old, aside)));
  if (moved.ok) return [`set what was left in ${folder.old} aside in ${aside}`];
  warn(`atomaut update: what was left in ${folder.old} was not set aside in ${aside}: ${messageOf(moved.error)}`);
  return [];
}

/** Take what is at the old path of `folder` away with `take`, with the link to the new one prepared beside it. A refusal takes the prepared link away again. THROWS what the filesystem refuses. */
function renameLeavingLink(folder: MovableFolder, take: TakeAway): void {
  const link = preparedLink(folder.old);
  makeLink(folder.next, link);
  const taken = attempt(take);
  if (!taken.ok) {
    drop(link);
    throw taken.error;
  }
  placeLink(folder, link);
}

/** Give what is at the `old` path of a folder its `next` one. A folder is renamed; a file is linked there, and `placeLink` takes its old name. THROWS what the filesystem refuses, a file already there included. */
function moveWithoutReplacing({ old, next }: MovableFolder): void {
  const give = statOf(old)?.isDirectory() ? renameSync : linkSync;
  give(old, next);
}

/** Where the link that will stand at `old` is prepared. */
const preparedLink = (old: string): string => `${old}.moved-link`;

/**
 * Put a link at the old path of `folder` and drop the prepared `link`. Something can stand there still: the old name of a file that is now linked at the new path, or what a live run wrote since. It is renamed
 * aside and the link tried once more; aside, the old name of the moved file is removed and anything else stays. THROWS what the filesystem refuses.
 */
export function placeLink(folder: MovableFolder, link: string): void {
  const place = () => makeLink(folder.next, folder.old);
  if (!attempt(place).ok) {
    if (isPresent(folder.old)) takeAway(folder);
    place();
  }
  drop(link);
}

/** Rename what stands at the old path of `folder` aside, and remove it there when the new path holds that very file. */
function takeAway(folder: MovableFolder): void {
  const aside = asidePathOf(folder);
  renameSync(folder.old, aside);
  if (isSecondName(aside, folder.next)) drop(aside);
}

/** Where what is set aside from the old path of `folder` goes. */
const asidePathOf = (folder: MovableFolder): string => folder.asideIn?.() ?? join(folder.next, `left-in-old-${nameStamp()}`);

/**
 * Make a folder that was not moved reachable at its new path, when nothing is there: without it the release that runs next starts on an empty folder. A link the filesystem refuses is passed over, because
 * the caller has said already why the folder stayed.
 * @param folder the folder that stayed
 */
export function linkBackToOld(folder: FolderPaths): void {
  if (hasMoved(folder) || isPresent(folder.next)) return;
  attempt(() => makeLink(folder.old, folder.next));
}

/** Whether a call of {@link moveFolder} would move something: the `folder` itself, or what was left at its old path. */
export const isWaitingToMove = (folder: MovableFolder): boolean => !hasMoved(folder) && (!isPresentAtNext(folder) || folder.isLeftover(folder.old));

/** Whether the `folder` moved and is there, so a path that names the old one can be written as the new one. */
export const isMovedAndPresent = (folder: FolderPaths): boolean => hasMoved(folder) && isPresentAtNext(folder);

/** Whether the `folder` is no longer at its old path: nothing is there, or only the link a move leaves. */
export const hasMoved = (folder: FolderPaths): boolean => !isPresent(folder.old) || isLinkTo(folder.old, folder.next);

/** Whether the new path of `folder` holds the folder itself: something is there, and it is not the link back to a folder that was not moved. */
const isPresentAtNext = (folder: FolderPaths): boolean => isPresent(folder.next) && !isLinkTo(folder.next, folder.old);

/** Whether `path` is a link whose own target, not what that target leads to, is `target`. */
export function isLinkTo(path: string, target: string): boolean {
  const isLink = statOf(path)?.isSymbolicLink() ?? false;
  return isLink && resolve(dirname(path), readlinkSync(path)) === target;
}

/** Whether anything stands at `path`, a link that leads nowhere included. */
const isPresent = (path: string): boolean => statOf(path) !== undefined;

/** Whether `path` and `other` are two names of one file, so that removing `path` loses nothing. One name reached through a linked folder is not: the file has no second one. */
function isSecondName(path: string, other: string): boolean {
  const [one, two] = [statOf(path), statOf(other)];
  return one !== undefined && one.nlink > 1 && one.dev === two?.dev && one.ino === two.ino;
}

const statOf = (path: string) => lstatSync(path, { throwIfNoEntry: false });

const makeLink = (target: string, path: string): void => symlinkSync(target, path, "dir");

const drop = (path: string): void => rmSync(path);
