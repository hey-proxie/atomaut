/**
 * What holds one run to its share of memory (HEY-487): at each look of the board, a memory folder over {@link RUN_SHARE_BYTES} is marked full, so new folders go to the drive until it is back under, and one over
 * {@link RUN_CEILING_BYTES} has its largest entries removed until it is under its share. They are throwaway by definition, and one failed test costs less than a host out of memory.
 */
import { constants } from "node:fs";
import { lstat, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { removeRunRoot, requirePrivate } from "../../test-host/private-temporary.ts";
import { RUN_TMP_PREFIX } from "../../test-host/session-temporary.ts";
import type { EntrySize, LimitSeams, Say } from "./limits.types.ts";

export const RUN_SHARE_BYTES = 1024 ** 3;
export const RUN_CEILING_BYTES = 2 * RUN_SHARE_BYTES;

/** The file that tells the preload its folder takes nothing new. */
export const FULL_MARKER = ".full";

/**
 * This machine's sizes and log.
 * @param say where a line of the limits goes
 * @param measure how big an entry is
 */
export const liveLimitSeams = (say: Say, measure: LimitSeams["bytesUnder"] = bytesUnder): LimitSeams => ({ bytesUnder: measure, say });

/**
 * The bytes `path` holds in memory, itself and all below it; a symlink is measured as itself and never followed. What goes while it is read counts as nothing.
 * @param path the entry to measure
 */
export async function bytesUnder(path: string): Promise<number> {
  const info = await attemptAsync(() => lstat(path));
  if (!info.ok) return 0;
  let bytes = info.value.blocks * 512;
  if (!info.value.isDirectory()) return bytes;
  const listed = await attemptAsync(() => readdir(path));
  const names = listed.ok ? listed.value : [];
  for (const name of names) bytes += await bytesUnder(join(path, name));
  return bytes;
}

export class MemoryLimits {
  readonly #base: string;
  readonly #seams: LimitSeams;
  #isLooking = false;

  /**
   * The limits of the memory folders under `base`.
   *
   * @param base the base of the memory folders
   * @param seams how sizes are read and lines said
   */
  constructor(base: string, seams: LimitSeams) {
    this.#base = base;
    this.#seams = seams;
  }

  /** Look at every run's folder once; a look that comes while one runs is skipped. Never rejects. */
  async onSample(): Promise<void> {
    if (this.#isLooking) return;
    this.#isLooking = true;
    const listed = await attemptAsync(() => readdir(this.#base, { withFileTypes: true }));
    const entries = listed.ok ? listed.value : [];
    const runs = entries.filter((entry) => entry.isDirectory() && entry.name.startsWith(RUN_TMP_PREFIX));
    for (const run of runs) await this.#hold(join(this.#base, run.name));
    this.#isLooking = false;
  }

  async #hold(folder: string): Promise<void> {
    const held = await attemptAsync(async () => {
      const entries = await this.#entriesOf(folder);
      let total = entries.reduce((sum, { bytes }) => sum + bytes, 0);
      if (total > RUN_CEILING_BYTES) total = await this.#removeLargest(folder, entries, total);
      await (total > RUN_SHARE_BYTES ? markFull(folder) : unmarkFull(folder));
    });
    if (!held.ok && !isGone(held.error)) this.#seams.say(`the memory folder ${folder} could not be held to its limits: ${messageOf(held.error)}`);
  }

  async #entriesOf(folder: string): Promise<EntrySize[]> {
    const listed = await readdir(folder);
    const names = listed.filter((name) => name !== FULL_MARKER);
    const entries: EntrySize[] = [];
    for (const name of names) entries.push({ name, bytes: await this.#seams.bytesUnder(join(folder, name)) });
    return entries;
  }

  /**
   * Remove the largest of the `entries` of `folder` until `total` is within the share, and answer what is left.
   *
   * @param folder the run's folder
   * @param entries what it holds
   * @param total the bytes they hold together
   */
  async #removeLargest(folder: string, entries: readonly EntrySize[], total: number): Promise<number> {
    this.#seams.say(`the memory folder ${folder} holds ${gigabytes(total)}, over its ceiling of ${gigabytes(RUN_CEILING_BYTES)}: its largest entries are removed`);
    const largestFirst = entries.toSorted((a, b) => b.bytes - a.bytes);
    let left = total;
    for (const entry of largestFirst) {
      if (left <= RUN_SHARE_BYTES) break;
      left -= await this.#freedBy(folder, entry);
    }
    return left;
  }

  /** Remove the entry `name` of `folder`, which holds `bytes`, and answer the bytes that freed. One that will not go is said and frees none; where something of it went by itself, it is measured again. */
  async #freedBy(folder: string, { name, bytes }: EntrySize): Promise<number> {
    const path = join(folder, name);
    const removed = await attemptAsync(() => this.#remove(path));
    if (!removed.ok && isGone(removed.error)) return bytes - (await this.#seams.bytesUnder(path));
    this.#seams.say(removed.ok ? `removed ${path} (${gigabytes(bytes)})` : `${path} could not be removed: ${messageOf(removed.error)}`);
    return removed.ok ? bytes : 0;
  }

  async #remove(path: string): Promise<void> {
    const info = await lstat(path);
    if (info.isDirectory()) await removeRunRoot(path, this.#base);
    else await unlink(requirePrivate(path, this.#base));
  }
}

/** Mark `folder` full. A link in the marker's place is not followed: one that leads nowhere would fail as a folder that has gone does. */
async function markFull(folder: string): Promise<void> {
  await writeFile(join(folder, FULL_MARKER), "", { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW });
}

async function unmarkFull(folder: string): Promise<void> {
  const removed = await attemptAsync(() => unlink(join(folder, FULL_MARKER)));
  if (!removed.ok && !isGone(removed.error)) throw removed.error;
}

const isGone = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

const gigabytes = (bytes: number): string => `${(bytes / RUN_SHARE_BYTES).toFixed(1)} GB`;

const messageOf = (error: unknown): string => (Error.isError(error) ? error.message.split("\n", 1)[0]! : String(error));
