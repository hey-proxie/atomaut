// @ts-check
/**
 * A used version's folder whose index has grown too large is set aside (HEY-390): renamed to its doomed name, from where it goes whole, and Node makes the folder again. Taking old entries never
 * repairs it, because an ext4 folder's index does not shrink when entries go, and ext4 refuses new entries once the index is full.
 * @module
 */
import { type Stats } from "node:fs";
import { basename } from "node:path";

import { statOrNull } from "./cache-root.ts";
import type { Pass, SetAsideFolder } from "./pass.types.ts";
import { megabytes } from "./report.ts";
import { doomedPathOf, isInPile, renameToDoomed } from "./whole-folder.ts";

/** A folder whose index, its own size, is greater than this many bytes is set aside. */
const INDEX_LIMIT_BYTES = 64 * 1e6;

/** The size of the index of the folder at `path`, with its `info`, as the `pass` reads it: its own size where no other is given. */
export const indexBytesOf = (pass: Pass, path: string, info: Stats): number => pass.options.indexBytes?.(path) ?? info.size;

/** Whether an index of `indexBytes` is over the limit. PURE. */
export const isOverIndexLimit = (indexBytes: number): boolean => indexBytes > INDEX_LIMIT_BYTES;

/** Sets aside in the `pass` the used folder at `path`, with its `info`, when its index is over the limit: its doomed path, or null when it keeps its name, which the `pass` says why. */
export function setAside(pass: Pass, path: string, info: Stats): string | null {
  const indexBytes = indexBytesOf(pass, path, info);
  if (!isOverIndexLimit(indexBytes)) return null;
  const [aside, renamed] = [{ folder: basename(path), indexBytes }, renameIfAllowed(pass, path, info.birthtimeMs)];
  if ("failure" in renamed) {
    noteKeptName(pass, aside, renamed.failure);
    return null;
  }
  record(pass, aside);
  pass.tally.folder(`${aside.folder}: set aside, its index was ${megabytes(indexBytes)}`);
  return renamed.target;
}

/** Says in the `pass` that the `folder`, whose index of `indexBytes` is over the limit, keeps its name, and `why`. */
function noteKeptName(pass: Pass, { folder, indexBytes }: SetAsideFolder, why: string): void {
  pass.tally.note(`${folder} has an index of ${megabytes(indexBytes)}, over the limit, and was not set aside: ${why}`);
}

/** Keeps in the status what the `pass` has just set `aside`. A write that fails, as on a full disk, must not stop the removals that would free it. */
function record(pass: Pass, aside: SetAsideFolder): void {
  try {
    pass.options.recordSetAside(aside);
  } catch (error) {
    pass.tally.note(`${aside.folder} was set aside, but the status could not say so: ${(error as Error).message}`);
  }
}

/** Renames the folder at `path`, made at `created`, to its doomed name when the `pass` may. */
function renameIfAllowed(pass: Pass, path: string, created: number): ReturnType<typeof renameToDoomed> {
  const kept = whyKept(pass, path, created);
  return kept === null ? renameToDoomed(path) : { failure: kept };
}

/**
 * Why the `pass` may not rename the folder at `path`, made at `created`, or null when it may. The doomed folder is looked for now and not in the list the pass began with: it may have been finished
 * since, and a rename onto an empty one would succeed.
 */
function whyKept(pass: Pass, path: string, created: number): string | null {
  const doomed = doomedPathOf(path);
  if (statOrNull(doomed)?.isDirectory()) return `${basename(doomed)} is still there and is emptied first`;
  if (isInPile(pass, created) && !pass.options.mayClearPile()) return "it was there before the first run and waits for: atomaut prune-compile-cache --allow-clearing";
  return pass.options.mode === "pass" ? null : "a listing renames nothing";
}
